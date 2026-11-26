#!/usr/bin/env node
// resource-pubkey-report.mjs
// 节点侧取证脚本：读取当前 DSH resource 私钥，导出公钥 PEM + keyId（用于 attestation 修复）。
// 放在 C:\eaagp\node-agent 下运行（与 session-protocol.mjs 同目录）：
//   node resource-pubkey-report.mjs
//   node resource-pubkey-report.mjs --out C:\eaagp\secrets\resource-pubkey.json
// 选项：
//   --artifact-root <path>   默认从 resident.env 的 ARTIFACT_ROOT 读取；否则 ..\artifacts
//   --instance-id <id>       默认从 resident.env 的 INSTANCE_ID 读取
//   --node-agent-dir <path>  默认脚本所在目录
//   --env <path>             默认找 <node-agent-dir>\resident.env 或 <node-agent-dir>\..\secrets\resident.env
//   --out <path>             额外写 JSON 文件
// 退出码：0=成功；2=私钥缺失；1=其它错误
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--artifact-root') opts.artifactRoot = argv[++i];
    else if (a === '--instance-id') opts.instanceId = argv[++i];
    else if (a === '--node-agent-dir') opts.nodeAgentDir = argv[++i];
    else if (a === '--env') opts.env = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
  }
  return opts;
}
function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
function resolveMaybe(base, p) {
  if (!p) return null;
  return isAbsolute(p) ? p : resolve(base, p);
}

const opts = parseArgs(process.argv.slice(2));
const nodeAgentDir = resolve(opts.nodeAgentDir ?? __dirname);
const envPath = opts.env
  ? resolve(opts.env)
  : (existsSync(join(nodeAgentDir, 'resident.env'))
    ? join(nodeAgentDir, 'resident.env')
    : (existsSync(join(nodeAgentDir, '..', 'secrets', 'resident.env'))
      ? join(nodeAgentDir, '..', 'secrets', 'resident.env')
      : null));
if (!envPath || !existsSync(envPath)) {
  console.log(JSON.stringify({ ok: false, error: 'RESIDENT_ENV_NOT_FOUND', nodeAgentDir }, null, 2));
  process.exit(1);
}
const env = parseEnv(readFileSync(envPath, 'utf8'));
const instanceId = opts.instanceId ?? env.INSTANCE_ID ?? null;
if (!instanceId) {
  console.log(JSON.stringify({ ok: false, error: 'INSTANCE_ID_MISSING', envPath }, null, 2));
  process.exit(1);
}
const artifactRoot = resolveMaybe(nodeAgentDir, opts.artifactRoot ?? env.ARTIFACT_ROOT ?? '..\\artifacts');
const keyFile = join(artifactRoot, instanceId, 'resource-key.ed25519.pkcs8');
if (!existsSync(keyFile)) {
  console.log(JSON.stringify({ ok: false, error: 'RESOURCE_KEY_MISSING', keyFile, artifactRoot, instanceId, envPath }, null, 2));
  process.exit(2);
}

const { loadOrCreateResourceIdentity } = await import(pathToFileURL(join(nodeAgentDir, 'session-protocol.mjs')).href);
const identity = loadOrCreateResourceIdentity(artifactRoot, instanceId);
const result = {
  ok: true,
  taskId: 'node-task-0003-resource-attestation-repair',
  nodeId: env.NODE_ID ?? null,
  instanceId,
  tenantId: env.TENANT_ID ?? null,
  controlPlane: env.CONTROL_PLANE ?? null,
  envPath,
  artifactRoot,
  keyFile,
  keyId: identity.keyId,
  publicKeyPem: identity.publicKey,
  publicKeySha256: (await import('node:crypto')).createHash('sha256').update(identity.publicKey).digest('hex'),
  generatedAt: new Date().toISOString(),
};
const json = JSON.stringify(result, null, 2);
console.log(json);
if (opts.out) {
  writeFileSync(resolve(opts.out), json + '\n', { encoding: 'utf8' });
  console.error('[resource-pubkey-report] written: ' + resolve(opts.out));
}
