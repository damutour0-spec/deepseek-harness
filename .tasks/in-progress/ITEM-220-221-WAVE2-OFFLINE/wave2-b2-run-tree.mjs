// Provisions a wave-2 RUN directory from repo files and generated lab material.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertLab182RunPath,
  cleanupRunDir,
  configValuesFromInput,
  materializeNodeConfig,
  nodeAgentConfigPath,
  nodeAgentLogPath,
  writeControlledConfig,
} from './wave2-executable-gate.mjs';
import { EXPECTED_DUMP_SHA256 } from './wave2-b2-freeze.mjs';
import { generateLabMaterials, labEnvTemplate } from './wave2-b2-materials.mjs';
import { validateLab182EnvText } from './wave2-b2-host-plan.mjs';

const LAB_DIR = '.tasks/in-progress/ITEM-182-EXTERNAL-LAB';
export const LAB182_NODE_ID = 'node.lab.182';
export const LAB182_INSTANCE_ID = 'dsh.lab182.node.lab.182';
export const LAB182_RESOURCE_ID = 'dshres.lab182.node.lab.182';
export const LAB182_TENANT_ID = 'tenant-a';

export const NODE_AGENT_COPY_EXCLUDED = Object.freeze([
  'test',
  'node_modules',
  'config.env.example',
  'resident.env.example',
]);

function lfSha256(text) {
  const lf = String(text).replace(/\r\n/g, '\n');
  return createHash('sha256').update(lf).digest('hex');
}

function shouldCopyAgentFile(name) {
  if (NODE_AGENT_COPY_EXCLUDED.includes(name)) return false;
  if (name.endsWith('.ps1') || name.endsWith('.cmd') || name.endsWith('.example')) return false;
  return true;
}

function copyNodeAgentRuntime(repo, dest) {
  const source = join(repo, 'node-agent');
  mkdirSync(dest, { recursive: true });
  const copied = [];
  for (const name of readdirSync(source)) {
    const from = join(source, name);
    if (!statSync(from).isFile() || !shouldCopyAgentFile(name)) continue;
    copyFileSync(from, join(dest, name));
    try { chmodSync(join(dest, name), name.endsWith('.mjs') || name.endsWith('.json') || name.endsWith('.md') ? 0o644 : 0o644); } catch { /* host ACL */ }
    copied.push(`node-agent/${name}`);
  }
  return copied.sort();
}

function cleanProcessEnv() {
  return {
    PATH: process.env.PATH ?? '',
    SystemRoot: process.env.SystemRoot ?? '',
    PATHEXT: process.env.PATHEXT ?? '',
    COMSPEC: process.env.COMSPEC ?? '',
    TEMP: process.env.TEMP ?? '',
    TMP: process.env.TMP ?? '',
  };
}

function spawnNode(args, cwd, env) {
  return spawnSync(process.execPath, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
  });
}

export const PRIVATE_KEY_RE = /BEGIN [A-Z0-9 ]*PRIVATE KEY/;
export const PRIVATE_KEY_MARKER_RE = /\bPRIVATE\s+KEY\b/i;
export const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/;
export const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i;
const SENSITIVE_KEY_NAME_RE = /^(?:privateKey|private_key|password|ritToken|rit_token|token|jwt|secret)$/i;
const CONFIG_SENSITIVE_ASSIGN_RE = /^\s*(?:RIT_TOKEN|AUTH_TOKEN|ACCESS_TOKEN|LAB_PG_PASSWORD|PGPASSWORD|PASSWORD)\s*=\s*\S+/mi;

function hasSensitiveJsonField(value) {
  if (Array.isArray(value)) return value.some((item) => hasSensitiveJsonField(item));
  if (!value || typeof value !== 'object') return false;
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEY_NAME_RE.test(key) && item !== null && item !== undefined && item !== '') return true;
    if (hasSensitiveJsonField(item)) return true;
  }
  return false;
}

function leaked(text) {
  const body = String(text ?? '');
  return PRIVATE_KEY_RE.test(body) || JWT_TOKEN_RE.test(body) || BEARER_TOKEN_RE.test(body);
}

export function smokeNodeAgent(runDir) {
  const root = String(runDir).replace(/\\/g, '/');
  const agentDir = join(root, 'node-agent');
  const agentFile = join(agentDir, 'node-agent.mjs');
  const reasons = [];
  const checked = [];
  for (const name of readdirSync(agentDir)) {
    if (!name.endsWith('.mjs')) continue;
    const result = spawnNode(['--check', join(agentDir, name)], agentDir, cleanProcessEnv());
    checked.push(name);
    if (result.status !== 0) reasons.push(`check:${name}`);
  }
  const url = pathToFileURL(agentFile).href;
  const imported = spawnNode(['--input-type=module', '-e', `await import(${JSON.stringify(url)});\nconsole.log('IMPORT_OK');`], agentDir, cleanProcessEnv());
  if (imported.status !== 0 || !String(imported.stdout ?? '').includes('IMPORT_OK') || leaked(imported.stdout) || leaked(imported.stderr)) {
    reasons.push('import');
  }
  const production = spawnNode(['--input-type=module', '-e', `await import(${JSON.stringify(url)});\nconsole.log('IMPORT_OK');`], agentDir, {
    ...cleanProcessEnv(),
    DEPLOYMENT_ENV: 'production',
    CONTROL_PLANE: 'http://localhost:3000',
    MTLS_CLIENT_CERT_FILE: join(root, 'certs', 'node.lab.182.pem'),
    MTLS_CLIENT_KEY_FILE: join(root, 'certs', 'node.lab.182.key'),
    MTLS_CA_FILE: join(root, 'certs', 'ca.pem'),
  });
  if (production.status === 0 || String(production.stdout ?? '').includes('IMPORT_OK')) reasons.push('production-http');
  const missing = spawnNode(['--input-type=module', '-e', `await import(${JSON.stringify(url)});\nconsole.log('IMPORT_OK');`], agentDir, {
    ...cleanProcessEnv(),
    DEPLOYMENT_ENV: 'lab',
    CONTROL_PLANE: 'https://localhost:14433',
    MTLS_CLIENT_CERT_FILE: join(agentDir, 'missing-cert.pem'),
    MTLS_CLIENT_KEY_FILE: join(agentDir, 'missing-key.pem'),
    MTLS_CA_FILE: join(agentDir, 'missing-ca.pem'),
  });
  if (missing.status === 0 || String(missing.stdout ?? '').includes('IMPORT_OK')) reasons.push('missing-ca');
  const placeholder = spawnNode(['--input-type=module', '-e', `await import(${JSON.stringify(url)});\nconsole.log('IMPORT_OK');`], agentDir, {
    ...cleanProcessEnv(),
    MTLS_CLIENT_CERT_FILE: '__LAB_NODE_CERT_FILE__',
    MTLS_CLIENT_KEY_FILE: '__LAB_NODE_KEY_FILE__',
    MTLS_CA_FILE: '__LAB_CA_FILE__',
  });
  if (placeholder.status === 0 || String(placeholder.stdout ?? '').includes('IMPORT_OK')) reasons.push('placeholder');
  const configPath = join(agentDir, 'config.env');
  const savedConfig = readFileSync(configPath);
  rmSync(configPath, { force: true });
  let started;
  try {
    started = spawnNode(['./node-agent.mjs'], agentDir, cleanProcessEnv());
  } finally {
    writeFileSync(configPath, savedConfig, { mode: 0o600 });
  }
  if (started.status === 0 || !String(started.stderr ?? '').includes('NODE_ID')) reasons.push('startup-config');
  if (leaked(started.stderr)) reasons.push('startup-leak');
  return {
    ok: reasons.length === 0,
    reasons,
    checked: checked.length,
    imported: reasons.includes('import') ? false : true,
    failClosed: !reasons.some((reason) => ['production-http', 'missing-ca', 'placeholder', 'startup-config'].includes(reason)),
  };
}

function composeEnvText(root, materials, password, jwt, identity) {
  // LAB_ERP_DB_CONNECT_STRING stays on the non-routable placeholder until B-2
  // copies the read-only secrets without rewriting them. applyReadonlySecretHandoff
  // then writes the non-secret connect basis into this env.
  return [
    'COMPOSE_PROJECT_NAME=eaagp-lab182',
    'LAB182_LABEL=LAB182',
    'LAB_DEPLOYMENT_ENV=lab',
    'LAB_GOVERNANCE_IMAGE_TAG=deploy-governance:window1-407bc56-20261225',
    'LAB_GOVERNANCE_IMAGE_ID=sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917',
    '# WAVE2_EXPECTED_IMAGE_TAG and WAVE2_EXPECTED_IMAGE_ID are backfilled together after the isolated image build. Do not invent a digest here.',
    'LAB_CADDY_PORT=14433',
    'LAB_PG_PORT=15432',
    'LAB_NETWORK=eaagp-lab182-net',
    `LAB_CERTS_DIR=${root}/certs`,
    `LAB_SECRETS_DIR=${root}/secrets`,
    `LAB_EVIDENCE_DIR=${root}/evidence`,
    `LAB_NODE_AGENT_DIR=${root}/node-agent`,
    `LAB_PGDATA=${root}/pgdata`,
    `LAB_DUMP_PATH=${root}/current-20261225.dump`,
    `LAB_DUMP_SHA256=${EXPECTED_DUMP_SHA256}`,
    `LAB_ORACLE_INSTANTCLIENT_DIR=${root}/instantclient`,
    'LAB_PG_USER=mfg',
    'LAB_PG_DB_NAME=mfg_governance_lab',
    `LAB_PG_PASSWORD=${password}`,
    `LAB_JWT_SECRET=${jwt}`,
    'DEPLOYMENT_ENV=lab',
    'NODE_ENV=lab',
    'AUTH_DISABLED=false',
    'LEASE_ENFORCEMENT=enforce',
    'RUNTIME_IDENTITY_MODE=enforce',
    'RUNTIME_IDENTITY_LEGACY_JWT=deny',
    'RUNTIME_IDENTITY_PRIVATE_KEY_FILE=/run/secrets/rit-private.pem',
    'RUNTIME_IDENTITY_KEY_PURPOSE=runtime-identity',
    `LAB_RIT_KEY_KID=${materials.publicKeyIds.rit}`,
    `LAB_RIT_KEY_FINGERPRINT=${materials.rit.fingerprint}`,
    'QMS_DB_MODE=mysql',
    'QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json',
    'QMS_DB_POOL_MAX=2',
    'QMS_DB_CONNECT_TIMEOUT_MS=5000',
    'QMS_DB_QUERY_TIMEOUT_MS=8000',
    'ERP_ADAPTER_MODE=real',
    'ERP_BACKEND=oracle-db',
    'ERP_DB_CLIENT_LIB_DIR=/opt/oracle/instantclient_19_28',
    `LAB_ERP_DB_CONNECT_STRING=${materials.isolation.erpConnect}`,
    `LAB_ERP_DB_USER=${materials.isolation.erpUser}`,
    'ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json',
    'ERP_WRITE_BACKEND=ssh-program',
    'LAB_QMS_SAMPLE_PRODUCT_NO=3000042352',
    'LAB_ERP_SAMPLE_WORK_ORDER=AEMF-21120001',
    'LAB_ERP_SAMPLE_MATERIAL_CODE=01-3-001-1157001',
    '# MARKET_* stay unset (compose.lab182.yml defaults all MARKET_* to false/empty so MARKET remains closed).',
    `LAB_NODE_ID=${identity.nodeId}`,
    `LAB_NODE_INSTANCE_ID=${identity.instanceId}`,
    `LAB_NODE_RESOURCE_ID=${identity.resourceId}`,
    `LAB_SESSION_RESOURCE_ID=${identity.resourceId}`,
    `LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE=${materials.paths.sessionKeysFile}`,
    `LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE=${materials.paths.releaseKeysFile}`,
    `LAB_NODE_TENANT=${identity.tenantId}`,
    'LAB_CADDY_HOST=localhost',
    `LAB_NODE_CERT_FILE=${root}/certs/node.lab.182.pem`,
    `LAB_NODE_KEY_FILE=${root}/certs/node.lab.182.key`,
    `LAB_CA_FILE=${root}/certs/ca.pem`,
    `LAB_SERVER_CERT_FILE=${root}/certs/server.pem`,
    `LAB_SERVER_KEY_FILE=${root}/certs/server.key`,
    'LAB_ALLOWED_MARKET_FLAGS=',
    '',
  ].join('\n');
}

export function provisionRunTree({
  runDir,
  repoRoot,
  nodeId = LAB182_NODE_ID,
  resourceId = LAB182_RESOURCE_ID,
  instanceId = LAB182_INSTANCE_ID,
  tenantId = LAB182_TENANT_ID,
  sessionId = 'session.lab',
  taskId = 'task.lab',
  principal = 'service.wave2-lab',
} = {}) {
  const checked = assertLab182RunPath(runDir);
  if (!checked.ok) return { ok: false, reasons: checked.reasons };
  const root = String(runDir).replace(/\\/g, '/');
  const repo = String(repoRoot ?? '').replace(/\\/g, '/');
  const templatePath = join(repo, '.tasks', 'in-progress', 'ITEM-220-221-WAVE2-OFFLINE', 'node-agent.config.env.example');
  let template = '';
  try {
    template = readFileSync(templatePath, 'utf8');
    if (!existsSync(join(repo, 'node-agent', 'node-agent.mjs'))) throw new Error('missing');
  } catch {
    return { ok: false, reasons: ['repo-file'] };
  }
  const identity = { nodeId, instanceId, resourceId, tenantId };
  const materials = generateLabMaterials(root, { nodeId, resourceId, tenantId });
  if (!materials.ok) return { ok: false, reasons: [materials.tlsReason || 'materials', ...(materials.reasons ?? [])], materials };
  const agentDir = join(root, 'node-agent');
  const copied = copyNodeAgentRuntime(repo, agentDir);
  if (!copied.includes('node-agent/node-agent.mjs') || !copied.includes('node-agent/rit.mjs') || !copied.includes('node-agent/package.json')) {
    return { ok: false, reasons: ['agent-copy'] };
  }
  const packageJson = JSON.parse(readFileSync(join(agentDir, 'package.json'), 'utf8'));
  const dependencyCount = Object.keys(packageJson.dependencies ?? {}).length;
  const bundles = join(repo, 'bundles').replace(/\\/g, '/');
  const values = configValuesFromInput({
    sessionResourceId: resourceId,
    caddyPort: '14433',
    nodeCertFile: materials.paths.nodeCertFile,
    nodeKeyFile: materials.paths.nodeKeyFile,
    caFile: materials.paths.caFile,
    sessionKeysFile: materials.paths.sessionKeysFile,
    releaseKeysFile: materials.paths.releaseKeysFile,
    dshCli: 'unused',
    nodeId,
    instanceId,
  });
  let configText = materializeNodeConfig(template, values);
  if (existsSync(bundles)) configText = configText.replace('DSH_BUNDLE_ROOT=../bundles', `DSH_BUNDLE_ROOT=${bundles}`);
  const written = writeControlledConfig(nodeAgentConfigPath(root), configText, root);
  const password = readFileSync(materials.paths.dbPasswordFile, 'utf8').trim();
  const jwt = readFileSync(materials.paths.jwtSecretFile, 'utf8').trim();
  const evidenceDir = join(root, 'evidence');
  mkdirSync(evidenceDir, { recursive: true });
  const labText = materializeNodeConfig(labEnvTemplate(), {
    LAB_PG_PASSWORD: password,
    LAB_JWT_SECRET: jwt,
    LAB_CA_FILE: materials.paths.caFile,
    LAB_SERVER_CERT_FILE: materials.paths.serverCertFile,
    LAB_SERVER_KEY_FILE: materials.paths.serverKeyFile,
    LAB_NODE_CERT_FILE: materials.paths.nodeCertFile,
    LAB_NODE_KEY_FILE: materials.paths.nodeKeyFile,
    LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE: materials.paths.sessionKeysFile,
    LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE: materials.paths.releaseKeysFile,
    LAB_SESSION_RESOURCE_ID: resourceId,
    LAB_RIT_TOKEN_FILE: materials.paths.ritTokenFile,
    LAB_RIT_KEY_KID: materials.publicKeyIds.rit,
    LAB_RIT_KEY_FINGERPRINT: materials.rit.fingerprint,
    LAB_CERTS_DIR: materials.paths.certsDir,
    LAB_SECRETS_DIR: materials.paths.secretsDir,
    LAB_EVIDENCE_DIR: evidenceDir.replace(/\\/g, '/'),
    LAB_NODE_AGENT_DIR: agentDir.replace(/\\/g, '/'),
  });
  const labPath = join(root, 'lab.env');
  writeFileSync(labPath, labText, { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(labPath, 0o600); } catch { /* host ACL */ }
  const composeEnv = composeEnvText(root, materials, password, jwt, identity);
  const composeEnvPath = join(root, '.env.lab182');
  writeFileSync(composeEnvPath, composeEnv, { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(composeEnvPath, 0o600); } catch { /* host ACL */ }
  const envCheck = validateLab182EnvText(composeEnv, root);
  mkdirSync(join(root, 'pgdata'), { recursive: true });
  mkdirSync(join(root, 'instantclient'), { recursive: true });
  writeFileSync(join(root, 'instantclient', 'NOT_INSTALLED.txt'), 'Oracle Instant Client is not installed by the offline generator.\n');
  writeFileSync(join(root, 'pgdata', 'VOLUME_NOTE.txt'), 'compose.lab182.yml uses named volume eaagp-lab182-pgdata. This directory is only a host note.\n');
  const composeDir = join(root, 'compose');
  mkdirSync(composeDir, { recursive: true });
  copyFileSync(join(repo, LAB_DIR, 'compose.lab182.yml'), join(composeDir, 'compose.lab182.yml'));
  copyFileSync(join(repo, LAB_DIR, 'Caddyfile.lab182'), join(composeDir, 'Caddyfile.lab182'));
  const context = {
    sessionId,
    taskId,
    resourceId,
    principal,
    ritTokenFile: materials.paths.ritTokenFile,
  };
  const contextPath = join(root, 'auth', 'context.json');
  writeFileSync(contextPath, `${JSON.stringify(context, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(contextPath, 0o600); } catch { /* host ACL */ }
  const logPath = nodeAgentLogPath(root);
  mkdirSync(dirname(logPath), { recursive: true });
  const scan = scanPublicRunFiles(root);
  const smoke = smokeNodeAgent(root);
  const sourceText = readFileSync(join(repo, 'node-agent', 'node-agent.mjs'), 'utf8');
  const summary = {
    ok: scan.ok === true && smoke.ok === true && envCheck.ok === true && !labText.includes('__') && !configText.includes('__') && !composeEnv.includes('__'),
    config: written,
    agent: {
      path: join(agentDir, 'node-agent.mjs').replace(/\\/g, '/'),
      lfSha256: lfSha256(sourceText),
      files: copied,
      excluded: ['node-agent/test/**', 'node-agent/*.example', 'node-agent/*.ps1', 'node-agent/*.cmd'],
      packageInstall: dependencyCount === 0 ? 'not-required' : 'host-npm-ci',
      packageLock: existsSync(join(repo, 'node-agent', 'package-lock.json')),
      bundlesPresent: existsSync(bundles),
    },
    labEnv: { path: labPath.replace(/\\/g, '/'), placeholderFree: !labText.includes('__') },
    composeEnv: {
      path: composeEnvPath.replace(/\\/g, '/'),
      placeholderFree: envCheck.ok,
      dumpPresent: envCheck.dumpPresent,
      instantClientReady: envCheck.instantClientReady,
      namedVolume: envCheck.namedVolume,
    },
    logPath,
    materials: { tls: materials.tls, paths: materials.paths, publicKeyIds: materials.publicKeyIds, rit: materials.rit, isolation: materials.isolation, nodeId: materials.nodeId, resourceId: materials.resourceId, tenantId: materials.tenantId },
    identity,
    readonlyHandoff: {
      status: 'PLACEHOLDER',
      executed: false,
      envKeys: ['LAB_ERP_DB_CONNECT_STRING', 'LAB_ERP_DB_USER'],
      erpUser: 'LCCS',
      placeholderConnect: materials.isolation.erpConnect,
      mode: '0600',
      owner: 'root:root',
      forbids: ['erp-ssh.json', 'production-private-key', '.env.prod'],
      prewindowRejectsInvalid: true,
    },
    smoke: { ok: smoke.ok, checked: smoke.checked, imported: smoke.imported, failClosed: smoke.failClosed },
    scan,
  };
  if (!summary.ok) summary.reasons = [...(scan.reasons ?? []), ...(smoke.reasons ?? []), ...(envCheck.reasons ?? [])];
  if (JSON.stringify(summary).includes(password) || JSON.stringify(summary).includes(jwt)) return { ok: false, reasons: ['summary-leaked'] };
  return summary;
}

export function scanPublicRunFiles(runDir) {
  const root = String(runDir).replace(/\\/g, '/');
  const normalize = (file) => String(file).replace(/\\/g, '/');
  const configEnvFile = normalize(nodeAgentConfigPath(root));
  const contextFile = normalize(join(root, 'auth', 'context.json'));
  const runtimeFile = normalize(join(root, 'node-agent', 'node-agent.mjs'));
  const trustedKeyFiles = [
    normalize(join(root, 'keys', 'session-trusted-public-keys.json')),
    normalize(join(root, 'keys', 'release-trusted-public-keys.json')),
  ];
  const pemPublicFiles = [
    normalize(join(root, 'keys', 'rit-public.pem')),
    normalize(join(root, 'certs', 'server.pem')),
    normalize(join(root, 'certs', 'ca.pem')),
  ];
  const reasons = [];

  for (const file of [configEnvFile, contextFile]) {
    const text = readFileSync(file, 'utf8');
    if (text.includes('__')) reasons.push(`placeholder:${file}`);
    if (PRIVATE_KEY_RE.test(text)) reasons.push(`secret:${file}`);
    if (JWT_TOKEN_RE.test(text) || BEARER_TOKEN_RE.test(text)) reasons.push(`token:${file}`);
    if (file === configEnvFile && CONFIG_SENSITIVE_ASSIGN_RE.test(text)) reasons.push(`secret:${file}`);
  }
  try {
    const context = JSON.parse(readFileSync(contextFile, 'utf8'));
    if (context.ritToken || context.password || hasSensitiveJsonField(context)) reasons.push('context-secret');
  } catch {
    reasons.push(`secret:${contextFile}`);
  }

  {
    const text = readFileSync(runtimeFile, 'utf8');
    if (PRIVATE_KEY_RE.test(text)) reasons.push(`secret:${runtimeFile}`);
    if (JWT_TOKEN_RE.test(text)) reasons.push(`token:${runtimeFile}`);
  }

  for (const file of pemPublicFiles) {
    const text = readFileSync(file, 'utf8');
    if (PRIVATE_KEY_RE.test(text) || PRIVATE_KEY_MARKER_RE.test(text)) reasons.push(`secret:${file}`);
    if (JWT_TOKEN_RE.test(text) || BEARER_TOKEN_RE.test(text)) reasons.push(`token:${file}`);
  }

  for (const file of trustedKeyFiles) {
    const text = readFileSync(file, 'utf8');
    if (PRIVATE_KEY_RE.test(text) || PRIVATE_KEY_MARKER_RE.test(text)) reasons.push(`secret:${file}`);
    if (JWT_TOKEN_RE.test(text) || BEARER_TOKEN_RE.test(text)) reasons.push(`token:${file}`);
    try {
      const parsed = JSON.parse(text);
      if (hasSensitiveJsonField(parsed)) reasons.push(`secret:${file}`);
    } catch {
      reasons.push(`secret:${file}`);
    }
  }

  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}

export function clearNodeAgentLog(runDir) {
  const logPath = nodeAgentLogPath(runDir);
  rmSync(logPath, { force: true });
  return { ok: true, logPath, absent: true };
}

export function teardownRunTree(runDir) {
  clearNodeAgentLog(runDir);
  return cleanupRunDir(runDir);
}
