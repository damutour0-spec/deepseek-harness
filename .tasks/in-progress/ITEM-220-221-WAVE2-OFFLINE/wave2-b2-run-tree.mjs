// Provisions a wave-2 RUN directory from repo files and generated lab material.
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  assertCleanupPath,
  cleanupRunDir,
  configValuesFromInput,
  materializeNodeConfig,
  nodeAgentConfigPath,
  nodeAgentLogPath,
  writeControlledConfig,
} from './wave2-executable-gate.mjs';
import { generateLabMaterials, labEnvTemplate } from './wave2-b2-materials.mjs';

function lfSha256(text) {
  const lf = String(text).replace(/\r\n/g, '\n');
  return createHash('sha256').update(lf).digest('hex');
}

function fillTemplate(template, values) {
  return materializeNodeConfig(template, values);
}

export function provisionRunTree({ runDir, repoRoot, resourceId = 'dshres.lab', sessionId = 'session.lab', taskId = 'task.lab', principal = 'service.wave2-lab' } = {}) {
  const checked = assertCleanupPath(runDir);
  if (!checked.ok) return { ok: false, reasons: checked.reasons };
  const root = String(runDir).replace(/\\/g, '/');
  const repo = String(repoRoot ?? '').replace(/\\/g, '/');
  const sourceAgent = join(repo, 'node-agent', 'node-agent.mjs');
  const templatePath = join(repo, '.tasks', 'in-progress', 'ITEM-220-221-WAVE2-OFFLINE', 'node-agent.config.env.example');
  let sourceText = '';
  let template = '';
  try {
    sourceText = readFileSync(sourceAgent, 'utf8');
    template = readFileSync(templatePath, 'utf8');
  } catch {
    return { ok: false, reasons: ['repo-file'] };
  }
  const materials = generateLabMaterials(root);
  if (!materials.ok) return { ok: false, reasons: [materials.tlsReason || 'materials', ...(materials.reasons ?? [])], materials };
  const agentDir = join(root, 'node-agent');
  mkdirSync(agentDir, { recursive: true });
  const agentCopy = join(agentDir, 'node-agent.mjs');
  copyFileSync(sourceAgent, agentCopy);
  try { chmodSync(agentCopy, 0o644); } catch { /* host ACL */ }
  const values = configValuesFromInput({
    sessionResourceId: resourceId,
    caddyPort: '14433',
    nodeCertFile: materials.paths.nodeCertFile,
    nodeKeyFile: materials.paths.nodeKeyFile,
    caFile: materials.paths.caFile,
    sessionKeysFile: materials.paths.sessionKeysFile,
    releaseKeysFile: materials.paths.releaseKeysFile,
    dshCli: 'unused',
  });
  const configText = materializeNodeConfig(template, values);
  const written = writeControlledConfig(nodeAgentConfigPath(root), configText, root);
  const password = readFileSync(materials.paths.dbPasswordFile, 'utf8').trim();
  const labText = fillTemplate(labEnvTemplate(), {
    LAB_PG_PASSWORD: password,
    LAB_CA_FILE: materials.paths.caFile,
    LAB_NODE_CERT_FILE: materials.paths.nodeCertFile,
    LAB_NODE_KEY_FILE: materials.paths.nodeKeyFile,
    LAB_GOVERNANCE_CERT_FILE: materials.paths.governanceCertFile,
    LAB_GOVERNANCE_KEY_FILE: materials.paths.governanceKeyFile,
    LAB_SESSION_TRUSTED_PUBLIC_KEYS_FILE: materials.paths.sessionKeysFile,
    LAB_RELEASE_TRUSTED_PUBLIC_KEYS_FILE: materials.paths.releaseKeysFile,
    LAB_SESSION_RESOURCE_ID: resourceId,
    LAB_RIT_TOKEN_FILE: materials.paths.ritTokenFile,
  });
  const labPath = join(root, 'lab.env');
  writeFileSync(labPath, labText, { encoding: 'utf8', mode: 0o600 });
  try { chmodSync(labPath, 0o600); } catch { /* host ACL */ }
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
  const summary = {
    ok: scan.ok === true && !labText.includes('__') && !configText.includes('__'),
    config: written,
    agent: { path: agentCopy.replace(/\\/g, '/'), lfSha256: lfSha256(sourceText) },
    labEnv: { path: labPath.replace(/\\/g, '/'), placeholderFree: !labText.includes('__') },
    logPath,
    materials: { tls: materials.tls, paths: materials.paths, publicKeyIds: materials.publicKeyIds },
    scan,
  };
  if (JSON.stringify(summary).includes(password)) return { ok: false, reasons: ['summary-leaked'] };
  return summary;
}

export function scanPublicRunFiles(runDir) {
  const root = String(runDir).replace(/\\/g, '/');
  const normalize = (file) => String(file).replace(/\\/g, '/');
  const configFiles = [nodeAgentConfigPath(root), join(root, 'auth', 'context.json')].map(normalize);
  const publicFiles = [
    ...configFiles,
    normalize(join(root, 'node-agent', 'node-agent.mjs')),
    normalize(join(root, 'keys', 'session-trusted-public-keys.json')),
    normalize(join(root, 'keys', 'release-trusted-public-keys.json')),
  ];
  const reasons = [];
  for (const file of publicFiles) {
    const text = readFileSync(file, 'utf8');
    if (configFiles.includes(file) && text.includes('__')) reasons.push(`placeholder:${file}`);
    if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(text)) reasons.push(`secret:${file}`);
  }
  const context = JSON.parse(readFileSync(join(root, 'auth', 'context.json'), 'utf8'));
  if (context.ritToken || context.password) reasons.push('context-secret');
  return { ok: reasons.length === 0, reasons };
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
