// item 117 / M4-B3 隔离 LAB（B 侧）：本地真实 node-agent 会话协议进程 + 隔离治理 DB + 真实治理 HTTP。
//
// 范围（A/C 确认的隔离设置）：
//   - 隔离 PostgreSQL（优先 Docker PG16；不可用则 embedded PostgreSQL 18.4，如实记录 PG16-Docker NOT RUN）；
//   - 真实治理 Fastify 生产装配 buildGovernanceApp（AUTH_DISABLED=false；AUTHZ_PEP_MODE 未设置；MARKET_* 未开启）；
//   - 隔离夹具数据（tenant/node/runtime/resource/release/grant；本地生成的测试 Ed25519 密钥）；
//   - 本地真实 node-agent 会话协议进程（node-agent-host.mjs：加载 node-agent/node-agent.mjs 的
//     createNodeSessionProtocol + session-client/session-loader/session-ready + transport.mjs），
//     经本地 mTLS 终止替身代理（注入 X-Client-Cert-Fingerprint）访问真实治理 HTTP。
//   - 只验证 CONTEXT metadata 回显/负向/边界；不连生产、不触 node.win.1、无生产凭据。
//
// 运行（仓库根目录；脚本自动从 governance/node_modules 注册 tsx loader）：
//   node .tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs
// 或在 governance/ 下（依赖 tsx 可解析）：
//   node --import tsx ../.tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs
// 前置：governance/node_modules 已安装（tsx/fastify/pg/embedded-postgres）；缺失时 fail-closed 退出。
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash, generateKeyPairSync, randomUUID, sign as edSign } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const GOV = join(ROOT, 'governance');
const NODE_AGENT = join(ROOT, 'node-agent');
const EVIDENCE = join(HERE, 'evidence');
const TMP = join(HERE, '.tmp', `run-${process.pid}-${randomUUID().slice(0, 8)}`);
const href = (path) => pathToFileURL(path).href;

const D = (char) => `sha256:${char.repeat(64)}`;
const TENANT = 'tenant-a';
const ADMIN = 'u.admin.item117';
const NODE_ID = 'node.item117.lab';
const INSTANCE_ID = 'instance.item117.lab';
const POSITION = 'pos.item117.lab';
const DB = 'mfg_item117_m4_b3_lab';
const PG_USER = 'mfg';
const PG_PASS = 'mfg';
const POLICY_VERSION = 'pol.item117.lab';
const ROLE_ID = 'role.item117.lab';
const ROLE_PACKAGE_ID = 'rpkg.item117.lab';
const ARTIFACT_ID = 'art.item117.lab';
const RELEASE_CONTENT_DIGEST = D('8');
const CONTEXT_REF = 'context.mfg-item-order';
const CONTEXT_VERSION = '1.2.0';
const EVAL_RUN_ID = 'aer.ctx.item117.lab';
const VERIFICATION_DIGEST = D('c');
const FINGERPRINT_HEX = createHash('sha256').update('item117-lab-node-cert-mtls-termination-standin').digest('hex');
const FINGERPRINT = FINGERPRINT_HEX.toUpperCase().match(/.{2}/g).join(':');
const RELEASE_ID = 'rel.item117.lab.positive';

const results = [];
const state = {
  app: null,
  pool: null,
  client: null,
  epg: null,
  proxy: null,
  dockerContainer: null,
  pg16Docker: { status: 'NOT RUN', detail: 'not attempted' },
  databaseMode: null,
  postgresVersion: null,
};

function redact(value, key = '', parentKey = '') {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => redact(item, '', key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [childKey, child] of Object.entries(value)) {
      if (/nonce/i.test(childKey) && !/present|match|length/i.test(childKey)) {
        out[childKey] = typeof child === 'string' ? '[redacted-lab-nonce]' : child;
      } else if (/password|privatekey|cookie|secret|token|authorization|credential/i.test(childKey)) {
        out[childKey] = '[redacted]';
      } else if (childKey === 'value' && parentKey === 'signature' && typeof child === 'string') {
        out[childKey] = '[redacted-lab-signature]';
      } else {
        out[childKey] = redact(child, childKey, key);
      }
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 4000) return `${value.slice(0, 240)}…[truncated ${value.length}]`;
  return value;
}

function record(id, title, verdict, detail = {}) {
  results.push({ id, title, verdict, ...redact(detail) });
  console.log(`[${verdict}] ${id} ${title}`);
}

function git(args) {
  const res = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 20000 });
  if (res.error || res.status !== 0) {
    return { ok: false, status: res.status ?? null, error: res.error?.message ?? String(res.stderr ?? '').trim().slice(0, 300) };
  }
  return { ok: true, stdout: String(res.stdout ?? '').trim() };
}

function readPackageVersion(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')).version ?? null; } catch { return null; }
}

function writeEvidence(summary) {
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, 'results.json'), `${JSON.stringify(redact(summary), null, 2)}\n`, 'utf8');
  writeFileSync(join(HERE, 'report.md'), renderReport(summary), 'utf8');
}

function prereqFailure(reason, details = {}) {
  const summary = {
    item: 'item 117 / M4-B3 isolated lab (B side)',
    generatedAt: new Date().toISOString(),
    isolation: 'isolated-lab-nonproduction',
    prerequisiteError: { reason, ...details },
    results: [{ id: 'prerequisites', title: '隔离 LAB 前置条件', verdict: 'FAIL', reason, ...details }],
    counts: { pass: 0, fail: 1, notRun: 0 },
    defects: [{ kind: 'prerequisite', reason }],
    claims: { m4Pass: false, admission: false, item182Verified: false, marketOpen: false },
  };
  try { writeEvidence(summary); } catch { /* best effort */ }
  console.error(`[item117-lab] PREREQUISITE FAILED: ${reason}`);
  process.exit(2);
}

function sanitizeAndSetLabEnv() {
  if (process.env.DEPLOYMENT_ENV === 'production' || process.env.NODE_ENV === 'production') {
    prereqFailure('refusing to run isolated lab with production environment markers (DEPLOYMENT_ENV/NODE_ENV=production)');
  }
  if (process.env.ITEM117_TARGET && process.env.ITEM117_TARGET !== 'isolated-lab') {
    prereqFailure(`ITEM117_TARGET=${process.env.ITEM117_TARGET} is not isolated-lab`);
  }
  const cleared = [];
  for (const key of Object.keys(process.env)) {
    if (/^(MARKET_|AUTHZ_PEP_|DATABASE_URL$|CONTROL_PLANE$|SERVICE_PRINCIPALS$|NATS_URL$|QMS_DB_MODE$|ERP_ADAPTER_MODE$|RELEASE_|DELIV_|SESSION_|NODE_ID$|INSTANCE_ID$|ARTIFACT_ROOT$|MTLS_|TLS_|ITEM117_)/.test(key)) {
      delete process.env[key];
      cleared.push(key);
    }
  }
  process.env.AUTH_DISABLED = 'false';
  process.env.NODE_ENV = 'test';
  process.env.DEPLOYMENT_ENV = 'lab';
  process.env.ITEM117_LAB_MARKER = 'item117-m4-b3-isolated-lab-nonproduction';
  process.env.JWT_SECRET = `item117-lab-jwt-${randomUUID()}-${randomUUID()}`;
  process.env.QMS_DB_MODE = 'mock';
  process.env.ERP_ADAPTER_MODE = 'mock';
  process.env.DELIV_READY_TIMEOUT_SECONDS = '120';
  process.env.DELIV_ALLOW_DEGRADED_READY = 'true';
  process.env.ITEM117_LAB_POLICY_VERSION = POLICY_VERSION;
  delete process.env.AUTHZ_PEP_MODE;
  if ('AUTHZ_PEP_MODE' in process.env) prereqFailure('AUTHZ_PEP_MODE must stay unset');
  if (Object.keys(process.env).some((key) => key.startsWith('MARKET_'))) prereqFailure('MARKET_* must stay unset');
  return { clearedAmbientKeys: cleared.sort() };
}

function nodeEnvForChild() {
  const allow = [
    'PATH', 'SystemRoot', 'SystemDrive', 'ComSpec', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA',
    'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
    'WINDIR', 'ProgramFiles', 'ProgramData', 'CommonProgramFiles',
  ];
  const env = {};
  for (const key of allow) if (process.env[key] !== undefined) env[key] = process.env[key];
  return env;
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function runDocker(args, timeout = 120000) {
  const res = spawnSync('docker', args, { encoding: 'utf8', timeout });
  return { ok: !res.error && res.status === 0, status: res.status ?? null, stdout: String(res.stdout ?? '').trim(), stderr: String(res.stderr ?? res.error?.message ?? '').trim() };
}

async function maybeDockerPg16(Client) {
  const info = runDocker(['info', '--format', '{{.ServerVersion}}'], 10000);
  if (!info.ok) {
    const reason = (info.stderr || info.stdout || info.error || 'docker CLI unavailable').split(/\r?\n/)[0].slice(0, 240);
    return { status: 'NOT RUN', detail: `Docker daemon unavailable in this environment: ${reason}` };
  }
  const port = 54320 + Math.floor(Math.random() * 200);
  const containerName = `item117-lab-pg16-${process.pid}-${randomUUID().slice(0, 6)}`;
  try {
    const started = runDocker([
      'run', '-d', '--name', containerName,
      '-e', `POSTGRES_PASSWORD=${PG_PASS}`, '-e', `POSTGRES_USER=${PG_USER}`,
      '-p', `127.0.0.1:${port}:5432`, 'postgres:16',
    ], 180000);
    if (!started.ok) throw new Error(started.stderr || `docker run exited ${started.status}`);
    state.dockerContainer = containerName;
    const deadline = Date.now() + 60000;
    let lastError = null;
    while (Date.now() < deadline) {
      const client = new Client({ host: '127.0.0.1', port, user: PG_USER, password: PG_PASS, database: 'postgres' });
      try {
        await client.connect();
        await client.query('SELECT 1');
        await client.end();
        const admin = new Client({ host: '127.0.0.1', port, user: PG_USER, password: PG_PASS, database: 'postgres' });
        await admin.connect();
        await admin.query(`CREATE DATABASE ${DB}`);
        await admin.end();
        return { status: 'PASS', detail: `Docker PG16 container ${containerName} on 127.0.0.1:${port}`, container: containerName, port, serverVersion: info.stdout };
      } catch (error) {
        lastError = error?.message ?? String(error);
        await client.end().catch(() => {});
        await sleep(1000);
      }
    }
    throw new Error(`Postgres 16 did not accept connections: ${lastError ?? 'timeout'}`);
  } catch (error) {
    if (state.dockerContainer) {
      runDocker(['rm', '-f', state.dockerContainer], 30000);
      state.dockerContainer = null;
    }
    return { status: 'NOT RUN', detail: `Docker PG16 attempt unavailable/failed, falling back to embedded PostgreSQL: ${String(error?.message ?? error).slice(0, 300)}` };
  }
}

async function openDatabase({ bootEmbeddedPostgres, freePort, Client }) {
  mkdirSync(TMP, { recursive: true });
  const docker = await maybeDockerPg16(Client);
  state.pg16Docker = docker;
  if (docker.status === 'PASS') {
    state.databaseMode = 'docker-postgres:16';
    return { host: '127.0.0.1', port: docker.port, user: PG_USER, password: PG_PASS, database: DB };
  }
  const pgDir = join(TMP, 'pgdata');
  let epg;
  try {
    epg = await bootEmbeddedPostgres({
      databaseDir: pgDir,
      user: PG_USER,
      password: PG_PASS,
      port: await freePort(),
      persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
  } catch (error) {
    const detail = String(error?.message ?? error);
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    epg = await bootEmbeddedPostgres({
      databaseDir: `${pgDir}-sqlascii`,
      user: PG_USER,
      password: PG_PASS,
      port: await freePort(),
      persistent: false,
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  state.epg = epg;
  await epg.createDatabase(DB);
  state.databaseMode = 'embedded-postgres';
  return { host: '127.0.0.1', port: epg.options.port, user: PG_USER, password: PG_PASS, database: DB };
}

function startLabProxy(govPort, fingerprint) {
  const log = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const headers = { ...req.headers };
      delete headers.host;
      delete headers['content-length'];
      delete headers['transfer-encoding'];
      delete headers.connection;
      delete headers['keep-alive'];
      delete headers['proxy-connection'];
      delete headers.expect;
      headers.host = `127.0.0.1:${govPort}`;
      headers['x-client-cert-fingerprint'] = fingerprint;
      if (body.length) headers['content-length'] = String(body.length);
      const upstream = createServerRequest({
        host: '127.0.0.1', port: govPort, method: req.method, path: req.url, headers,
      }, (up) => {
        const record = {
          method: req.method,
          path: String(req.url ?? '').split('?')[0],
          status: up.statusCode ?? null,
        };
        if (String(req.url ?? '').includes('?')) record.query = String(req.url).split('?')[1].replace(/[^&]*(token|secret|nonce)[^&]*/gi, '[redacted]');
        log.push(record);
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      });
      upstream.on('error', (error) => {
        log.push({ method: req.method, path: String(req.url ?? '').split('?')[0], status: 502, error: error.message });
        if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'LAB_PROXY_UPSTREAM_ERROR', message: error.message } }));
      });
      if (body.length) upstream.write(body);
      upstream.end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      server,
      port: server.address().port,
      log,
      close: () => new Promise((done) => server.close(() => done())),
    }));
  });
}

// createServerRequest is imported lazily via node:http to keep the proxy local-only.
let createServerRequest = null;

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 500) }; }
  return { status: response.status, headers: Object.fromEntries(response.headers.entries()), body };
}

function collectFiles(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, base, out);
    else out.push(relative(base, full).replace(/\\/g, '/'));
  }
  return out;
}

function flattenChecks(checks) {
  return Array.isArray(checks) ? checks : [];
}

function codeOfError(errorLike) {
  if (!errorLike) return null;
  if (errorLike.code) return String(errorLike.code);
  if (errorLike.error?.code) return String(errorLike.error.code);
  return null;
}

function renderReport(summary) {
  const lines = [
    '# item 117 / M4-B3 隔离 LAB（B 侧）报告',
    '',
    `- 生成时间：${summary.generatedAt}`,
    `- 隔离标记：\`${summary.isolation}\`；数据库：\`${summary.environment?.database?.mode ?? 'unknown'}\` / ${summary.environment?.database?.version ?? 'unknown'}`,
    `- 治理面：\`AUTH_DISABLED=${summary.environment?.governance?.authDisabled ?? 'unknown'}\`；\`AUTHZ_PEP_MODE=${summary.environment?.governance?.authzPepMode ?? 'unset'}\`；MARKET_*=${summary.environment?.governance?.marketFlags ?? 'unset'}`,
    `- node-agent：\`${summary.environment?.nodeAgent?.version ?? 'unknown'}\`（base commit \`${summary.environment?.nodeAgent?.baseCommit ?? 'unknown'}\`）；本地真实会话协议进程 + mTLS 终止替身代理（X-Client-Cert-Fingerprint，非真实 mTLS/外部 RIT）`,
    `- 结论计数：PASS ${summary.counts?.pass ?? 0} / FAIL ${summary.counts?.fail ?? 0} / NOT RUN ${summary.counts?.notRun ?? 0}`,
    '',
    '| id | verdict | title |',
    '|---|---|---|',
    ...(summary.results ?? []).map((item) => `| ${item.id} | ${item.verdict} | ${String(item.title).replace(/\|/g, '/')} |`),
    '',
    '原始脱敏结果：`evidence/results.json`（token / 私钥 / nonce / 签名原值已脱敏）。',
    '',
    '## 环境与命令',
    '',
    `- 运行命令（仓库根目录，已实跑）：\`node .tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs\`（脚本自动从 governance/node_modules 注册 tsx loader；亦可在 governance/ 下 \`node --import tsx ../.tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs\`）。`,
    `- PostgreSQL：${summary.environment?.database?.mode ?? 'unknown'} / ${summary.environment?.database?.version ?? 'unknown'}；PG16-Docker：${summary.environment?.database?.pg16Docker?.status ?? 'NOT RUN'}（${summary.environment?.database?.pg16Docker?.detail ?? ''}）。`,
    `- node-agent 进程：\`node .tasks/in-progress/ITEM-117-M4-B3-LAB/node-agent-host.mjs <output.json>\`（加载 node-agent/node-agent.mjs 的 createNodeSessionProtocol；完整 daemon main()/DSH 激活 NOT RUN）。`,
    '',
    '## 边界与不声称',
    '',
    '- 不连生产、不触 `node.win.1`、无生产凭据/DB/网络；未开启 MARKET_*；未设置 AUTHZ_PEP_MODE。',
    '- 不声称 M4 PASS、不声称准入转正、不声称 item 182 已验证；MARKET 保持关闭。',
    '- 真实 RIT/外部节点、真实引擎 RAGFlow/ContextForge、真实外部 QMS/ERP、PG16-Docker（若不可用）、完整 node-agent daemon/DSH 均 NOT RUN（详见 results.json）。',
    '',
    '## 观察（未改产品代码）',
    '',
    ...(summary.observations ?? []).map((item) => `- ${item}`),
    '',
    '## 缺陷',
    '',
    ...((summary.defects ?? []).length ? summary.defects.map((item) => `- ${typeof item === 'string' ? item : JSON.stringify(item)}`) : ['- 未发现需改产品代码的缺陷（详见 results.json 逐项结果）。']),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

async function main() {
  const envInfo = sanitizeAndSetLabEnv();
  mkdirSync(TMP, { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });

  // ---------- 前置检查（fail-closed） ----------
  const nodeMajor = Number(String(process.versions.node).split('.')[0]);
  if (!Number.isFinite(nodeMajor) || nodeMajor < 20) prereqFailure(`Node >= 20 required, got ${process.versions.node}`);
  const requiredFiles = [
    join(GOV, 'package.json'),
    join(GOV, 'src', 'index.ts'),
    join(GOV, 'src', 'compiler.ts'),
    join(GOV, 'src', 'release-signing.ts'),
    join(GOV, 'src', 'delivery', 'schema.ts'),
    join(GOV, 'src', 'delivery', 'session-manifest.ts'),
    join(GOV, 'src', 'auth-tokens.ts'),
    join(GOV, 'db', 'migrations.mjs'),
    join(GOV, 'test', 'embedded-pg-lifecycle.mjs'),
    join(NODE_AGENT, 'package.json'),
    join(NODE_AGENT, 'node-agent.mjs'),
    join(NODE_AGENT, 'session-protocol.mjs'),
    join(NODE_AGENT, 'session-client.mjs'),
    join(NODE_AGENT, 'session-loader.mjs'),
    join(NODE_AGENT, 'session-ready.mjs'),
    join(NODE_AGENT, 'transport.mjs'),
    join(HERE, 'node-agent-host.mjs'),
  ];
  const missingFiles = requiredFiles.filter((file) => !existsSync(file));
  const tsxApiPath = join(GOV, 'node_modules', 'tsx', 'dist', 'esm', 'api', 'index.mjs');
  const missingModules = [];
  for (const [label, probe] of [
    ['tsx', tsxApiPath],
    ['fastify', join(GOV, 'node_modules', 'fastify', 'package.json')],
    ['pg', join(GOV, 'node_modules', 'pg', 'package.json')],
    ['embedded-postgres', join(GOV, 'node_modules', 'embedded-postgres', 'package.json')],
  ]) {
    if (!existsSync(probe)) missingModules.push(label);
  }
  if (missingFiles.length || missingModules.length) {
    prereqFailure('missing repository files or governance node_modules dependencies', {
      missingFiles: missingFiles.map((file) => relative(ROOT, file).replace(/\\/g, '/')),
      missingModules,
      hint: 'run "npm install" in governance/ (or install dependencies so governance/node_modules contains tsx, fastify, pg, embedded-postgres)',
    });
  }

  // 注册 tsx loader（允许从仓库根 node .tasks/... 直接运行；--import tsx 亦可）。
  let tsxRegistration;
  try {
    const tsxApi = await import(href(tsxApiPath));
    if (typeof tsxApi.register === 'function') tsxApi.register();
    tsxRegistration = { ok: true, method: 'governance/node_modules/tsx register()' };
  } catch (error) {
    prereqFailure(`cannot register tsx loader from governance/node_modules: ${error?.message ?? String(error)}`);
  }

  // ---------- 动态加载依赖 / 治理模块（在环境变量设置之后） ----------
  const requireFromGov = createRequire(join(GOV, 'package.json'));
  const FastifyRaw = requireFromGov('fastify');
  const Fastify = typeof FastifyRaw === 'function' ? FastifyRaw : FastifyRaw.default;
  const pg = requireFromGov('pg');
  const { Client, Pool } = pg;
  const http = await import('node:http');
  createServerRequest = http.request;

  const { bootEmbeddedPostgres, freePort } = await import(href(join(GOV, 'test', 'embedded-pg-lifecycle.mjs')));
  const { migrations, ensureEaagpAppRole } = await import(href(join(GOV, 'db', 'migrations.mjs')));
  const { digestContent } = await import(href(join(GOV, 'src', 'compiler.ts')));
  const { bodyDigest, signDetached, RELEASE_MANIFEST_SCHEMA_VERSION } = await import(href(join(GOV, 'src', 'delivery', 'schema.ts')));
  const { keyIdForPublicKey } = await import(href(join(GOV, 'src', 'release-signing.ts')));
  const { buildGovernanceApp } = await import(href(join(GOV, 'src', 'index.ts')));
  const { issueToken } = await import(href(join(GOV, 'src', 'auth-tokens.ts')));
  const { deriveResourceId } = await import(href(join(GOV, 'src', 'flt-dsh-resource.ts')));
  const { loadOrCreateResourceIdentity } = await import(href(join(NODE_AGENT, 'session-protocol.mjs')));

  const RESOURCE_ID = deriveResourceId(TENANT, NODE_ID, INSTANCE_ID);

  // 测试生成 Ed25519 密钥（非生产）。
  function newKey() {
    const pair = generateKeyPairSync('ed25519');
    const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    return { privateKey, publicKey, keyId: keyIdForPublicKey(publicKey) };
  }
  const releaseKey = newKey();
  const sessionKey = newKey();
  const leaseKey = newKey();
  process.env.DELIV_SESSION_MANIFEST_PRIVATE_KEY = sessionKey.privateKey;
  process.env.DELIV_SESSION_MANIFEST_PUBLIC_KEY = sessionKey.publicKey;
  process.env.DELIV_SESSION_LEASE_PRIVATE_KEY = leaseKey.privateKey;
  process.env.DELIV_SESSION_LEASE_PUBLIC_KEY = leaseKey.publicKey;
  process.env.RELEASE_TRUSTED_PUBLIC_KEYS = JSON.stringify([{ keyId: releaseKey.keyId, publicKey: releaseKey.publicKey }]);

  const head = git(['rev-parse', 'HEAD']);
  const headSubject = git(['log', '-1', '--format=%s']);
  const branch = git(['branch', '--show-current']);
  const ancestorBase = git(['merge-base', '--is-ancestor', '4311dd9', 'HEAD']);
  const nodeAgentSource = readFileSync(join(NODE_AGENT, 'session-protocol.mjs'), 'utf8');
  const governanceManifestSource = readFileSync(join(GOV, 'src', 'delivery', 'session-manifest.ts'), 'utf8');
  const nodePrereqs = {
    tsx: tsxRegistration,
    node: process.version,
    nodeAgentVersion: readPackageVersion(join(NODE_AGENT, 'package.json')),
    governanceVersion: readPackageVersion(join(GOV, 'package.json')),
    head: head.ok ? head.stdout : null,
    headSubject: headSubject.ok ? headSubject.stdout : null,
    branch: branch.ok ? branch.stdout : null,
    containsBase4311dd9: ancestorBase.ok ? true : (ancestorBase.status === 1 ? false : null),
    nodeAgentHasItem117Whitelist: nodeAgentSource.includes("'verificationDigest'") && nodeAgentSource.includes("'evaluationRunId'"),
    nodeAgentEmptyEvalRunIdUsesContextEntryCode: /evaluationRunId[\s\S]{0,400}fail\(code,/m.test(nodeAgentSource),
    governanceHasItem117Whitelist: governanceManifestSource.includes("'verificationDigest'") && governanceManifestSource.includes("'evaluationRunId'"),
  };

  // ---------- 隔离数据库 + 迁移 + 夹具 ----------
  let dbConfig;
  try {
    dbConfig = await openDatabase({ bootEmbeddedPostgres, freePort, Client });
  } catch (error) {
    prereqFailure(`cannot start isolated PostgreSQL: ${error?.message ?? String(error)}`);
  }
  state.client = new Client(dbConfig);
  await state.client.connect();
  const client = state.client;
  state.postgresVersion = (await client.query('SELECT version() AS v')).rows[0].v;
  state.databaseMode = state.databaseMode;

  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(join(GOV, 'db', file), 'utf8').replace(/--[^\n]*/g, '');
    for (const part of sql.split(';').map((item) => item.trim()).filter(Boolean)) {
      await client.query(part);
    }
  }

  async function seedBase() {
    await client.query(
      `INSERT INTO tenants (id, code, name, status) VALUES ($1,$1,'item117 isolated lab','active') ON CONFLICT (id) DO NOTHING`,
      [TENANT],
    );
    await client.query(
      `INSERT INTO users (id, name, status) VALUES ($1,'Item117 Lab Admin','active') ON CONFLICT (id) DO NOTHING`,
      [ADMIN],
    );
    await client.query(
      `INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ($1,$2,true) ON CONFLICT DO NOTHING`,
      [ADMIN, TENANT],
    );
    await client.query(
      `INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ($1,'admin',$2)`,
      [ADMIN, TENANT],
    );
    await client.query(
      `INSERT INTO node (id, name, tenant_id, status, certificate_fingerprint, enrollment_status, revocation_epoch, capabilities)
       VALUES ($1,$1,$2,'active',$3,'enrolled',1,$4::jsonb)`,
      [NODE_ID, TENANT, FINGERPRINT, JSON.stringify(['context.provider.v1', 'knowledge.reference.v1', 'ontology.artifact.v1'])],
    );
    await client.query(
      `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks, runtime_version)
       VALUES ($1,$2,'ready',true,'0.2.2-rc.1')`,
      [INSTANCE_ID, NODE_ID],
    );
    await client.query(
      `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,'item117 lab role',$2,'active')`,
      [ROLE_ID, TENANT],
    );
    await client.query(
      `INSERT INTO role_package (id, role_id, version_label, runtime_requirements, content_digest)
       VALUES ($1,$2,'1.0',$3,$4)`,
      [ROLE_PACKAGE_ID, ROLE_ID, JSON.stringify({ minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' }), D('7')],
    );
    await client.query(
      `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, compiler_version, content_digest)
       VALUES ($1,$2,'dsh','0.2.2-rc.1','dsh-compiler-0.3.0',$3)`,
      [ARTIFACT_ID, ROLE_PACKAGE_ID, RELEASE_CONTENT_DIGEST],
    );
    await client.query(
      `INSERT INTO market_org_position_projection (position_id, tenant_id, status, display_name, position_version, position_digest, source)
       VALUES ($1,$2,'ACTIVE','item117 lab position','v1',$3,'SEC')`,
      [POSITION, TENANT, D('2')],
    );
  }

  function contextEntry(metadataOverrides = {}) {
    return {
      type: 'CONTEXT',
      ref: CONTEXT_REF,
      assetId: CONTEXT_REF,
      version: CONTEXT_VERSION,
      assetVersionId: `${CONTEXT_REF}@${CONTEXT_VERSION}`,
      indexBuildId: null,
      providerRef: 'cp-item117-context@1.2.0',
      delivery: 'REFERENCE',
      digest: D('b'),
      accessScope: `tenant:${TENANT}`,
      required: true,
      mandatory: true,
      metadata: {
        schemaVersion: 'eaagp.context/v1',
        supportedSections: ['work', 'realtime'],
        freshnessSeconds: 30,
        sourceKind: 'request-facts',
        verificationDigest: VERIFICATION_DIGEST,
        evaluationRunId: EVAL_RUN_ID,
        ...metadataOverrides,
      },
    };
  }

  function baseEntries(contextMetadataOverrides = {}, extraTop = {}) {
    return [
      {
        type: 'ROLE', ref: ROLE_ID, version: '1.0', digest: D('a'), delivery: 'CONFIG', mandatory: true,
        metadata: { roleSpecDigest: D('1') },
      },
      {
        type: 'POLICY', ref: 'policy.item117.lab', version: POLICY_VERSION, digest: D('d'), delivery: 'CONFIG', mandatory: true,
        metadata: { policyRef: 'policy.item117.lab', policyVersion: POLICY_VERSION, pdpPoints: ['PDP_SESSION'] },
      },
      {
        type: 'RUNTIME', ref: 'dsh', version: '0.2.2-rc.1', digest: D('e'), delivery: 'CONFIG', mandatory: true,
        metadata: {
          runtimeConfigDigest: D('f'), timeoutMs: 900000, maxConcurrency: 4,
          offlinePolicy: { mode: 'TTL_ONLY', maxOfflineSeconds: 900, highRiskToolsAllowed: false },
        },
      },
      contextEntry({ ...contextMetadataOverrides, ...extraTop }),
    ];
  }

  function buildReleaseManifest(releaseId, entries) {
    const releaseManifestId = `rmf.${releaseId}`;
    const body = {
      schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION,
      releaseManifestId,
      tenantId: TENANT,
      roleId: ROLE_ID,
      roleRevision: '1.0',
      rolePackageId: ROLE_PACKAGE_ID,
      rolePackageDigest: D('7'),
      releaseId,
      releaseContentDigest: RELEASE_CONTENT_DIGEST,
      artifactId: ARTIFACT_ID,
      compilerVersion: 'dsh-compiler-0.3.0',
      runtimeRequirements: {
        runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0',
        requiredCapabilities: ['executable'], os: ['windows', 'linux'], arch: ['x64'],
      },
      entries,
      policyRef: { policyVersion: POLICY_VERSION, digest: D('9') },
      createdAt: '2026-12-25T00:00:00.000Z',
      createdBy: 'svc.item117.lab',
      signingKeyId: releaseKey.keyId,
    };
    const contentDigest = bodyDigest(body);
    return {
      releaseManifestId,
      manifest: {
        ...body,
        contentDigest,
        signature: signDetached('release-manifest', RELEASE_MANIFEST_SCHEMA_VERSION, contentDigest, releaseKey),
      },
    };
  }

  async function seedRelease(releaseId, entries) {
    const built = buildReleaseManifest(releaseId, entries);
    const manifest = built.manifest;
    await client.query(
      `INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ($1,$2,$3,'APPROVED')`,
      [releaseId, ARTIFACT_ID, RELEASE_CONTENT_DIGEST],
    );
    await client.query(
      `INSERT INTO release_manifest
         (id, schema_version, tenant_id, release_id, role_id, role_package_id, role_package_digest, release_content_digest,
          artifact_id, compiler_version, runtime_requirements, entries, evaluation_run_id, evaluation_digest, content_digest,
          manifest, signature, signing_key_id, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'ACTIVE','svc.item117.lab')`,
      [
        built.releaseManifestId, manifest.schemaVersion, TENANT, releaseId, ROLE_ID, ROLE_PACKAGE_ID, D('7'),
        RELEASE_CONTENT_DIGEST, ARTIFACT_ID, 'dsh-compiler-0.3.0', JSON.stringify(manifest.runtimeRequirements),
        JSON.stringify(manifest.entries), 'evr.item117.lab', D('9'), manifest.contentDigest, JSON.stringify(manifest),
        JSON.stringify(manifest.signature), releaseKey.keyId,
      ],
    );
    await client.query(
      `INSERT INTO market_grant
         (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, listing_status_at_grant,
          revision_no, revision_digest, role_package_id, package_digest, release_id, release_content_digest,
          allowed_capabilities, capability_digest, environment_constraints, expires_at, revocation_epoch,
          approval_id, approval_payload_hash, requested_by, purpose, idempotency_key, create_request_digest, revision)
       VALUES ($1,$2,'ACTIVE','ORG_POSITION',$3,$4,'lst.item117.lab','PUBLISHED','lrev.1',$5,
         $6,$7,$8,$9,$10,$11,$12,NULL,1,$13,$14,$15,'item117 M4-B3 isolated lab grant',$16,$17,1)`,
      [
        `agr.${releaseId}`, TENANT,
        JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: [POSITION] }), D('1'), D('2'),
        ROLE_PACKAGE_ID, D('7'), releaseId, RELEASE_CONTENT_DIGEST,
        JSON.stringify({
          skills: [], tools: [],
          contexts: [{ contextRef: CONTEXT_REF, version: CONTEXT_VERSION }],
          dataScopes: ['QMS-READ'],
        }),
        D('3'), JSON.stringify({ fleetTags: ['item117-lab'], allowedExecutionModes: ['GATEWAY', 'CONNECTOR'] }),
        `apv.${releaseId}`, D('4'), JSON.stringify({ userId: ADMIN, orgPositionIds: [POSITION] }),
        `grant.${releaseId}`, D('4'),
      ],
    );
    return built;
  }

  await seedBase();
  await seedRelease(RELEASE_ID, baseEntries({ unknownKey: 'drop-me-governance' }));

  const negativeCases = [
    {
      id: 'empty-evaluationRunId',
      releaseId: 'rel.item117.neg.empty-eval',
      metadata: { evaluationRunId: '' },
      expectedCode: 'MF_INVALID_CONTEXT_ENTRY',
    },
    {
      id: 'whitespace-evaluationRunId',
      releaseId: 'rel.item117.neg.whitespace-eval',
      metadata: { evaluationRunId: '   ' },
      expectedCode: 'MF_INVALID_CONTEXT_ENTRY',
    },
    {
      id: 'bad-verificationDigest',
      releaseId: 'rel.item117.neg.bad-digest',
      metadata: { verificationDigest: 'sha256:not-a-digest' },
      expectedCode: 'MF_BAD_DIGEST',
    },
    {
      id: 'oversize-metadata-8kib',
      releaseId: 'rel.item117.neg.oversize-metadata',
      metadata: { note: 'x'.repeat(9 * 1024) },
      expectedCode: 'MF_INVALID_ENTRY',
    },
  ];
  for (const testCase of negativeCases) {
    await seedRelease(testCase.releaseId, baseEntries(testCase.metadata));
  }

  // ---------- 真实治理 HTTP + 隔离代理 ----------
  state.pool = new Pool({ ...dbConfig, max: 8 });
  state.app = Fastify({ logger: false });
  buildGovernanceApp(state.pool, state.app);
  await state.app.ready();
  await state.app.listen({ port: 0, host: '127.0.0.1' });
  const govPort = state.app.server.address().port;
  const govBase = `http://127.0.0.1:${govPort}`;
  state.proxy = await startLabProxy(govPort, FINGERPRINT);
  const proxyBase = `http://127.0.0.1:${state.proxy.port}`;

  // 资源身份密钥（与 node-agent 进程共享 ARTIFACT_ROOT 下的同一文件）。
  const artifactRoot = join(TMP, 'artifacts');
  const resourceIdentity = loadOrCreateResourceIdentity(artifactRoot, INSTANCE_ID);

  // 真实 FLT 两阶段注册（挑战 → Ed25519 签名 → 注册）；身份来自本地代理转发的证书指纹头。
  const fltHeaders = { 'content-type': 'application/json', 'x-client-cert-fingerprint': FINGERPRINT };
  const challengeRes = await fetchJson(`${govBase}/api/v1/market/dsh/resources/register/challenge`, {
    method: 'POST',
    headers: fltHeaders,
    body: JSON.stringify({
      tenantId: TENANT, nodeId: NODE_ID, runtimeInstanceId: INSTANCE_ID, nodePublicKey: resourceIdentity.publicKey,
    }),
  });
  let resourceRegistered = null;
  if (challengeRes.status !== 200 || !challengeRes.body?.challengeId || !challengeRes.body?.signatureInput) {
    record('prerequisites-resource-registration', '隔离资源注册（FLT 挑战）', 'FAIL', { challenge: challengeRes });
  } else {
    const challengeSignature = edSign(
      null,
      Buffer.from(String(challengeRes.body.signatureInput), 'utf8'),
      resourceIdentity.privateKey,
    ).toString('base64url');
    const registerRes = await fetchJson(`${govBase}/api/v1/market/dsh/resources/register`, {
      method: 'POST',
      headers: fltHeaders,
      body: JSON.stringify({
        tenantId: TENANT,
        nodeId: NODE_ID,
        runtimeInstanceId: INSTANCE_ID,
        displayName: 'item117 isolated lab DSH resource',
        fleetTags: ['item117-lab'],
        runtime: { type: 'dsh', version: '0.2.2-rc.1', capabilities: ['executable', 'observable', 'governable'] },
        nodePublicKey: resourceIdentity.publicKey,
        challengeId: challengeRes.body.challengeId,
        signature: challengeSignature,
        capacity: { maxConcurrentRuns: 2, sessionReserved: 1 },
      }),
    });
    resourceRegistered = registerRes;
    if (registerRes.status === 200 && registerRes.body?.resourceId === RESOURCE_ID) {
      await client.query('UPDATE flt_dsh_resource SET owner_user_id=$2 WHERE resource_id=$1', [RESOURCE_ID, ADMIN]);
    }
  }
  const resourceReady = resourceRegistered?.status === 200 && resourceRegistered?.body?.resourceId === RESOURCE_ID;
  if (!resourceReady) {
    record('prerequisites-resource-registration', '隔离资源注册（FLT）', 'FAIL', {
      expectedResourceId: RESOURCE_ID,
      challenge: { status: challengeRes.status, body: challengeRes.body },
      register: resourceRegistered,
    });
  }

  // ---------- 正向：E-01 创建会话（真实人类 JWT） ----------
  const adminToken = issueToken(ADMIN, { env: process.env });
  const e01Key = `item117-positive-${randomUUID()}`;
  const e01Body = {
    tenantId: TENANT,
    orgPositionId: POSITION,
    listingId: 'lst.item117.lab',
    grantId: `agr.${RELEASE_ID}`,
    purpose: 'item117 M4-B3 isolated lab CONTEXT metadata echo',
    requestedReleaseId: null,
    dataScopeRequests: ['QMS-READ'],
    resourceId: RESOURCE_ID,
  };
  const e01 = await fetchJson(`${govBase}/api/v1/market/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}`, 'idempotency-key': e01Key },
    body: JSON.stringify(e01Body),
  });
  const sessionId = e01.body?.sessionId ?? null;

  let nodeOut = null;
  let nodeLog = '';
  if (resourceReady && e01.status === 202 && sessionId) {
    const nodeOutputPath = join(TMP, 'node-agent-output.json');
    const nodeLogPath = join(TMP, 'node-agent.log');
    const childEnv = {
      ...nodeEnvForChild(),
      NODE_ID,
      INSTANCE_ID,
      CONTROL_PLANE: proxyBase,
      ARTIFACT_ROOT: artifactRoot,
      SESSION_PROTOCOL_ENABLED: 'true',
      SESSION_RESOURCE_ID: RESOURCE_ID,
      SESSION_TENANT_ID: TENANT,
      SESSION_API_BASE: '/market/sessions',
      SESSION_TRUSTED_PUBLIC_KEYS: JSON.stringify([{ keyId: sessionKey.keyId, publicKey: sessionKey.publicKey }]),
      DSH_RUNTIME_VERSION: '0.2.2-rc.1',
      DEPLOYMENT_ENV: 'lab',
      ITEM117_LAB_TMP_DIR: TMP,
      ITEM117_EXPECTED_SESSION_ID: sessionId,
      ITEM117_LAB_POLICY_VERSION: POLICY_VERSION,
    };
    const child = spawn(process.execPath, [join(HERE, 'node-agent-host.mjs'), nodeOutputPath], {
      cwd: ROOT,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    const exit = await new Promise((resolveExit) => {
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignore */ }
        resolveExit({ code: null, timedOut: true });
      }, 120000);
      child.on('error', (error) => { clearTimeout(timer); resolveExit({ code: null, error: error.message }); });
      child.on('close', (code) => { clearTimeout(timer); resolveExit({ code, timedOut: false }); });
    });
    nodeLog = `${out}\n${err}`.trim();
    writeFileSync(nodeLogPath, `${nodeLog}\n`, 'utf8');
    if (existsSync(nodeOutputPath)) {
      try { nodeOut = JSON.parse(readFileSync(nodeOutputPath, 'utf8')); } catch (error) {
        nodeOut = { fatal: { message: `cannot parse node output: ${error?.message ?? error}` } };
      }
    } else {
      nodeOut = { fatal: { message: 'node-agent-host did not write output', exit, logTail: nodeLog.slice(-1000) } };
    }
    if (exit.timedOut || exit.error || (exit.code !== 0 && !nodeOut?.runs)) {
      nodeOut = { ...(nodeOut ?? {}), processExit: exit };
    }
  } else {
    nodeOut = { skipped: true, reason: !resourceReady ? 'resource registration failed' : 'E-01 session creation failed', e01 };
  }

  const nodeChecks = flattenChecks(nodeOut?.nodeChecks);
  const nodeCheck = (id) => nodeChecks.find((check) => check.id === id) ?? null;
  const nodeRun = nodeOut?.runs?.find((run) => run.sessionId === sessionId) ?? nodeOut?.runs?.[0] ?? null;

  // ---------- 治理面负向（真实 HTTP E-01） ----------
  const negativeResults = [];
  const sessionCountBeforeNeg = Number((await client.query('SELECT count(*)::int AS n FROM market_session')).rows[0].n);
  for (const testCase of negativeCases) {
    const response = await fetchJson(`${govBase}/api/v1/market/sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
        'idempotency-key': `item117-${testCase.id}-${randomUUID()}`,
      },
      body: JSON.stringify({
        ...e01Body,
        grantId: `agr.${testCase.releaseId}`,
        purpose: `item117 negative ${testCase.id}`,
      }),
    });
    const errorCode = codeOfError(response.body?.error) ?? (response.body?.error?.code ?? null);
    negativeResults.push({
      id: testCase.id,
      releaseId: testCase.releaseId,
      metadataVariant: testCase.id === 'oversize-metadata-8kib'
        ? { note: `[x repeated ${9 * 1024} bytes]` }
        : testCase.metadata,
      expectedCode: testCase.expectedCode,
      status: response.status,
      error: response.body?.error ?? null,
      errorCode,
      pass: response.status === 422 && errorCode === testCase.expectedCode,
    });
  }
  const sessionCountAfterNeg = Number((await client.query('SELECT count(*)::int AS n FROM market_session')).rows[0].n);

  // ---------- DB 读回与追溯 ----------
  let sessionRow = null;
  let manifestRow = null;
  let leaseRow = null;
  let evidenceRows = [];
  let e01Decision = null;
  let positiveReleaseEntries = null;
  if (sessionId) {
    sessionRow = (await client.query(
      `SELECT session_id,status,tenant_id,principal_user_id,org_position_id,grant_id,release_id,release_manifest_id,
              release_manifest_digest,resource_id,attestation_digest,session_manifest_id,manifest_digest,lease_id,
              revocation_epoch,expires_at,created_at,updated_at
         FROM market_session WHERE session_id=$1`,
      [sessionId],
    )).rows[0] ?? null;
    manifestRow = (await client.query(
      `SELECT session_manifest_id,digest,schema_version,status,signing_key_id,manifest
         FROM market_session_manifest WHERE session_id=$1`,
      [sessionId],
    )).rows[0] ?? null;
    leaseRow = (await client.query(
      `SELECT lease_id,status,sequence,lease_generation,revocation_epoch,expires_at,created_at
         FROM market_lease WHERE session_id=$1`,
      [sessionId],
    )).rows[0] ?? null;
    evidenceRows = (await client.query(
      `SELECT evidence_row_id,client_evidence_id,status,declared_result,computed_result,error_code,steps,evidence,received_at
         FROM market_ready_evidence WHERE session_id=$1 ORDER BY received_at`,
      [sessionId],
    )).rows;
    e01Decision = (await client.query(
      `SELECT id,action,decision,reason,resource,subject_kind,environment->>'sessionId' AS environment_session_id
         FROM authorization_decisions WHERE action='mkt.session.create' AND resource=$1 ORDER BY decided_at DESC LIMIT 1`,
      [`market-session:${sessionId}`],
    )).rows[0] ?? null;
    const releaseRow = (await client.query(
      'SELECT manifest FROM release_manifest WHERE release_id=$1 AND status=$2',
      [RELEASE_ID, 'ACTIVE'],
    )).rows[0] ?? null;
    positiveReleaseEntries = releaseRow?.manifest?.entries ?? null;
  }

  const releaseContextEntry = Array.isArray(positiveReleaseEntries)
    ? positiveReleaseEntries.find((entry) => entry.type === 'CONTEXT')
    : null;
  const manifestContextEntry = manifestRow?.manifest?.entries?.find?.((entry) => entry.type === 'CONTEXT') ?? null;
  const nodeManifestContextEntry = nodeRun?.fetched?.manifest?.entries?.find?.((entry) => entry.type === 'CONTEXT') ?? null;

  function metadataSummary(entry) {
    if (!entry?.metadata) return null;
    return {
      keys: Object.keys(entry.metadata).sort(),
      verificationDigest: entry.metadata.verificationDigest ?? null,
      evaluationRunId: entry.metadata.evaluationRunId ?? null,
      unknownKeyPresent: Object.prototype.hasOwnProperty.call(entry.metadata, 'unknownKey'),
      metadataBytes: Buffer.byteLength(JSON.stringify(entry.metadata), 'utf8'),
    };
  }
  const releaseContextMeta = metadataSummary(releaseContextEntry);
  const manifestContextMeta = metadataSummary(manifestContextEntry);
  const nodeManifestContextMeta = metadataSummary(nodeManifestContextEntry);

  const nodeLoadedContext = nodeRun?.loadReport?.loaded?.find?.((item) => item.type === 'CONTEXT') ?? null;
  const nodeEvidenceLoadedContext = nodeRun?.evidence?.loaded?.find?.((item) => item.type === 'CONTEXT') ?? null;
  const dbEvidenceRow = evidenceRows.at(-1) ?? null;
  const dbEvidenceLoadedContext = dbEvidenceRow?.evidence?.loaded?.find?.((item) => item.type === 'CONTEXT') ?? null;
  const evidenceStepsAllPassed = Array.isArray(dbEvidenceRow?.steps) ? dbEvidenceRow.steps.every((step) => step?.passed === true) : false;

  const artifactFiles = collectFiles(artifactRoot);
  const contextFiles = artifactFiles.filter((file) => /context\.mfg-item-order|CONTEXT\./i.test(file));
  const leakedBodyKeys = (() => {
    const forbidden = new Set(['text', 'content', 'body', 'chunks', 'chunk', 'endpoint', 'secret', 'credentials', 'users']);
    const found = new Set();
    const walk = (value) => {
      if (Array.isArray(value)) { value.forEach(walk); return; }
      if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
          if (forbidden.has(key.toLowerCase())) found.add(key);
          walk(child);
        }
      }
    };
    walk(nodeLoadedContext);
    walk(nodeEvidenceLoadedContext);
    return [...found];
  })();

  // ---------- 节点回归 / 静态检查 / git diff --check ----------
  const nodeTestFiles = [
    'node-agent/test/knowledge-reference.test.mjs',
    'node-agent/test/session-manifest.test.mjs',
    'node-agent/test/session-ready.test.mjs',
  ];
  const nodeTests = spawnSync(process.execPath, ['--test', ...nodeTestFiles], {
    cwd: ROOT, encoding: 'utf8', timeout: 180000, env: nodeEnvForChild(),
  });
  const nodeTestsOut = `${nodeTests.stdout ?? ''}\n${nodeTests.stderr ?? ''}`;
  const parseTestCount = (label) => {
    const match = new RegExp(`(?:#|ℹ)\\s*${label}\\s+(\\d+)`).exec(nodeTestsOut);
    return match ? Number(match[1]) : null;
  };
  const nodeTestSummary = {
    status: nodeTests.status === 0 ? 'PASS' : 'FAIL',
    exitCode: nodeTests.status ?? null,
    error: nodeTests.error?.message ?? null,
    tests: parseTestCount('tests'),
    pass: parseTestCount('pass'),
    fail: parseTestCount('fail'),
    files: nodeTestFiles,
    tail: nodeTestsOut.trim().split(/\r?\n/).slice(-12),
  };

  const changedFiles = [
    '.tasks/in-progress/ITEM-117-M4-B3-LAB/run-item117-lab.mjs',
    '.tasks/in-progress/ITEM-117-M4-B3-LAB/node-agent-host.mjs',
    'node-agent/session-protocol.mjs',
    'node-agent/session-client.mjs',
    'node-agent/session-loader.mjs',
    'node-agent/session-ready.mjs',
    'node-agent/node-agent.mjs',
  ];
  const nodeChecksStatic = changedFiles.map((file) => {
    const res = spawnSync(process.execPath, ['--check', join(ROOT, file)], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
    const stderrText = String(res.stderr ?? '').trim().slice(0, 300);
    return { file, exitCode: res.status ?? null, error: res.error?.message ?? (stderrText || null), pass: res.status === 0 };
  });
  const gitDiffCheck = git(['diff', '--check']);
  const gitStatus = git(['status', '--porcelain']);

  // ---------- 汇总结果 ----------
  const envSummary = {
    isolation: 'isolated-lab-nonproduction',
    marker: process.env.ITEM117_LAB_MARKER,
    platform: `${process.platform} ${process.arch}`,
    node: process.version,
    cwd: ROOT,
    nodeAgent: {
      version: nodePrereqs.nodeAgentVersion,
      baseCommit: '4311dd9',
      head: nodePrereqs.head,
      headSubject: nodePrereqs.headSubject,
      branch: nodePrereqs.branch,
      containsBase4311dd9: nodePrereqs.containsBase4311dd9,
      hasItem117Whitelist: nodePrereqs.nodeAgentHasItem117Whitelist,
      emptyEvaluationRunIdUsesContextEntryCode: nodePrereqs.nodeAgentEmptyEvalRunIdUsesContextEntryCode,
    },
    governance: {
      version: nodePrereqs.governanceVersion,
      head: nodePrereqs.head,
      hasItem117Whitelist: nodePrereqs.governanceHasItem117Whitelist,
      authDisabled: process.env.AUTH_DISABLED,
      authzPepMode: 'AUTHZ_PEP_MODE' in process.env ? process.env.AUTHZ_PEP_MODE : 'unset',
      marketFlags: Object.keys(process.env).filter((key) => key.startsWith('MARKET_')),
      deploymentEnv: process.env.DEPLOYMENT_ENV,
      nodeEnv: process.env.NODE_ENV,
      qmsDbMode: process.env.QMS_DB_MODE,
      erpAdapterMode: process.env.ERP_ADAPTER_MODE,
    },
    database: {
      mode: state.databaseMode,
      version: state.postgresVersion,
      isolated: true,
      name: DB,
      pg16Docker: state.pg16Docker,
    },
    nodeAgentProcess: {
      command: 'node .tasks/in-progress/ITEM-117-M4-B3-LAB/node-agent-host.mjs <output.json>',
      transport: 'local HTTP → lab mTLS-termination-standin proxy (X-Client-Cert-Fingerprint) → governance buildGovernanceApp HTTP',
      realMtlsHandshake: false,
      realRit: false,
      nodeCapabilitiesFixture: ['context.provider.v1', 'knowledge.reference.v1', 'ontology.artifact.v1'],
      pepEvidenceInjectedByLab: true,
      fullDaemonMain: false,
      dshActivation: false,
      logTail: nodeLog ? redact(nodeLog.slice(-800)) : null,
      processExit: nodeOut?.processExit ?? nodeOut?.fatal ?? null,
    },
    ambientEnvClearedKeys: envInfo.clearedAmbientKeys,
    tsx: tsxRegistration,
    proxyRequests: state.proxy.log,
    resourceRegistration: resourceRegistered
      ? {
        status: resourceRegistered.status,
        resourceId: resourceRegistered.body?.resourceId ?? null,
        nodeKeyId: resourceRegistered.body?.nodeKeyId ?? null,
        attestationState: resourceRegistered.body?.attestationState ?? null,
        attestationExpiresAt: resourceRegistered.body?.attestationExpiresAt ?? null,
        resourceRevision: resourceRegistered.body?.revision ?? null,
      }
      : null,
  };

  // 1) 运行环境/目标
  const targetsOk = nodePrereqs.nodeAgentHasItem117Whitelist
    && nodePrereqs.governanceHasItem117Whitelist
    && nodePrereqs.containsBase4311dd9 === true
    && process.env.AUTH_DISABLED === 'false'
    && !('AUTHZ_PEP_MODE' in process.env)
    && dbConfig != null
    && state.pg16Docker.status !== 'FAIL';
  record('runtime-targets', '运行环境/目标（node-agent 4311dd9 基线、治理面、隔离 DB、AUTH_DISABLED=false、AUTHZ_PEP_MODE 未设置、MARKET_* 未开启）', targetsOk ? 'PASS' : 'FAIL', {
    nodePrereqs,
    environment: envSummary,
  });

  // 2) 治理面 E-01/E-02 正向（签名 Manifest CONTEXT 五项回显、未知键丢弃、digest/签名）
  const headerDigestMatches = nodeRun?.fetched?.headerDigest != null
    && nodeRun.fetched.headerDigest === nodeRun.fetched.manifest?.contentDigest
    && manifestRow?.digest === nodeRun.fetched.headerDigest;
  const nodeVerification = nodeRun?.fetched?.verification ?? null;
  const verificationChecksAllTrue = nodeVerification?.ok === true
    && Object.values(nodeVerification.checks ?? {}).every(Boolean);
  const governancePositiveOk = e01.status === 202
    && Boolean(sessionId)
    && nodeRun?.fetched?.manifest?.entries?.some?.((entry) => entry.type === 'CONTEXT')
    && manifestContextMeta?.verificationDigest === VERIFICATION_DIGEST
    && manifestContextMeta?.evaluationRunId === EVAL_RUN_ID
    && nodeManifestContextMeta?.verificationDigest === VERIFICATION_DIGEST
    && nodeManifestContextMeta?.evaluationRunId === EVAL_RUN_ID
    && headerDigestMatches
    && verificationChecksAllTrue
    && manifestRow?.manifest?.contentDigest === manifestRow?.digest;
  record('positive-governance-e01-e02-manifest', '正向：真实治理 HTTP E-01/E-02 签发并下发带 verificationDigest/evaluationRunId 的 CONTEXT 条目；digest/签名有效', governancePositiveOk ? 'PASS' : 'FAIL', {
    e01: { status: e01.status, body: e01.body },
    sessionId,
    headerDigestMatches,
    manifestRowDigest: manifestRow?.digest ?? null,
    manifestContextMeta,
    nodeManifestContextMeta,
    nodeVerification,
    signature: nodeRun?.fetched?.manifest?.signature ?? null,
  });

  // 3) 节点侧回显 + 引用登记语义
  const nodeEchoOk = nodeRun?.ok === true
    && nodeRun?.submission?.ok === true
    && nodeRun?.submission?.status === 'READY'
    && nodeRun?.preflight?.ok === true
    && nodeLoadedContext?.status === 'LOADED'
    && nodeLoadedContext?.delivery === 'REFERENCE'
    && nodeLoadedContext?.materialized === false
    && nodeLoadedContext?.registered === true
    && !Object.prototype.hasOwnProperty.call(nodeLoadedContext ?? {}, 'path')
    && nodeLoadedContext?.reference?.metadata?.verificationDigest === VERIFICATION_DIGEST
    && nodeLoadedContext?.reference?.metadata?.evaluationRunId === EVAL_RUN_ID
    && !Object.prototype.hasOwnProperty.call(nodeLoadedContext?.reference?.metadata ?? {}, 'unknownKey')
    && nodeEvidenceLoadedContext?.materialized === false
    && nodeEvidenceLoadedContext?.registered === true
    && nodeEvidenceLoadedContext?.reference?.metadata?.verificationDigest === VERIFICATION_DIGEST
    && nodeEvidenceLoadedContext?.reference?.metadata?.evaluationRunId === EVAL_RUN_ID
    && dbEvidenceLoadedContext?.reference?.metadata?.verificationDigest === VERIFICATION_DIGEST
    && dbEvidenceLoadedContext?.reference?.metadata?.evaluationRunId === EVAL_RUN_ID
    && dbEvidenceRow?.status === 'READY';
  record('positive-node-context-echo', '正向：本地真实 node-agent 进程 E-02 验签→装载→Ready：CONTEXT 回显 verificationDigest/evaluationRunId；materialized=false/registered=true/无 path', nodeEchoOk ? 'PASS' : 'FAIL', {
    nodeRun: nodeRun ? {
      ok: nodeRun.ok,
      phase: nodeRun.phase,
      errorCode: nodeRun.errorCode,
      preflight: nodeRun.preflight,
      submission: nodeRun.submission,
      loadReport: nodeRun.loadReport,
      loadedContext: nodeLoadedContext,
      evidenceLoadedContext: nodeEvidenceLoadedContext,
      evidenceSummary: nodeRun.evidence
        ? {
          readyEvidenceId: nodeRun.evidence.readyEvidenceId,
          sessionId: nodeRun.evidence.sessionId,
          sessionManifestId: nodeRun.evidence.sessionManifestId,
          sessionManifestDigest: nodeRun.evidence.sessionManifestDigest,
          result: nodeRun.evidence.result,
          runtimeConfigApplied: nodeRun.evidence.runtimeConfigApplied,
          pep: nodeRun.evidence.pep,
          executorVersions: nodeRun.evidence.executorVersions,
          signature: nodeRun.evidence.signature,
        }
        : null,
    } : null,
    dbEvidenceRow: dbEvidenceRow
      ? {
        evidenceRowId: dbEvidenceRow.evidence_row_id,
        status: dbEvidenceRow.status,
        declaredResult: dbEvidenceRow.declared_result,
        computedResult: dbEvidenceRow.computed_result,
        errorCode: dbEvidenceRow.error_code,
        dbEvidenceLoadedContext,
        stepsAllPassed: evidenceStepsAllPassed,
      }
      : null,
    pending: nodeOut?.pending ?? null,
    pendingError: nodeOut?.pendingError ?? null,
  });

  // 4) 未知键丢弃（治理面 + 节点）
  const governanceDroppedUnknownKey = releaseContextMeta?.unknownKeyPresent === true
    && manifestContextMeta?.unknownKeyPresent === false
    && nodeManifestContextMeta?.unknownKeyPresent === false;
  const nodeUnknownKeyCheck = nodeCheck('node-context-echo-unknown-key-dropped');
  const unknownKeyOk = governanceDroppedUnknownKey && nodeUnknownKeyCheck?.pass === true
    && !Object.prototype.hasOwnProperty.call(nodeLoadedContext?.reference?.metadata ?? {}, 'unknownKey');
  record('positive-unknown-key-dropped', '未知键不注入：ReleaseManifest 未知键在治理面规范化时丢弃；节点侧白名单同样丢弃（不进入 loaded/reference.metadata）', unknownKeyOk ? 'PASS' : 'FAIL', {
    releaseContextMeta,
    manifestContextMeta,
    nodeManifestContextMeta,
    nodeUnknownKeyCheck,
    nodeLoadedReferenceMetadataKeys: Object.keys(nodeLoadedContext?.reference?.metadata ?? {}).sort(),
  });

  // 5) 仅登记引用：不物化/无正文/不落盘
  const referenceOnlyOk = nodeLoadedContext?.materialized === false
    && nodeLoadedContext?.registered === true
    && !Object.prototype.hasOwnProperty.call(nodeLoadedContext ?? {}, 'path')
    && nodeEvidenceLoadedContext?.materialized === false
    && contextFiles.length === 0
    && leakedBodyKeys.length === 0
    && nodeCheck('node-load-reference-only')?.pass === true;
  record('positive-reference-only-no-materialization', '仅登记引用：materialized=false / registered=true / 无 path / 无正文 / 无 CONTEXT 落盘文件', referenceOnlyOk ? 'PASS' : 'FAIL', {
    nodeLoadedContext: nodeLoadedContext ?? null,
    contextFilesInArtifactRoot: contextFiles,
    artifactFiles,
    leakedBodyKeys,
    nodeLoadReferenceOnlyCheck: nodeCheck('node-load-reference-only'),
  });

  // 6) digest/签名/8KiB 上限不变
  const nodeOversizeCheck = nodeCheck('node-oversize-metadata-8kib');
  const governanceOversize = negativeResults.find((item) => item.id === 'oversize-metadata-8kib');
  const unchangedOk = verificationChecksAllTrue
    && manifestRow?.manifest?.contentDigest === manifestRow?.digest
    && nodeRun?.evidence?.sessionManifestDigest === nodeRun?.fetched?.manifest?.contentDigest
    && evidenceStepsAllPassed
    && nodeOversizeCheck?.pass === true
    && governanceOversize?.pass === true;
  record('positive-digest-signature-8kib-unchanged', 'digest/签名/8KiB metadata 上限不变：节点与治理面验签/摘要一致；>8KiB 在两侧均拒绝（MF_INVALID_ENTRY）', unchangedOk ? 'PASS' : 'FAIL', {
    verificationChecksAllTrue,
    manifestDigestDb: manifestRow?.digest ?? null,
    nodeHeaderDigest: nodeRun?.fetched?.headerDigest ?? null,
    nodeManifestContentDigest: nodeRun?.fetched?.manifest?.contentDigest ?? null,
    evidenceSessionManifestDigest: nodeRun?.evidence?.sessionManifestDigest ?? null,
    evidenceStepsAllPassed,
    nodeOversizeCheck,
    governanceOversize,
  });

  // 7) 可追溯 ID
  const traceabilityOk = Boolean(
    sessionRow
    && manifestRow
    && leaseRow
    && dbEvidenceRow
    && e01Decision
    && sessionRow.status === 'READY'
    && leaseRow.status === 'ACTIVE'
    && dbEvidenceRow.status === 'READY'
    && e01Decision.decision === 'ALLOW'
    && e01Decision.reason === 'SESSION_CREATE_ALLOWED'
    && sessionRow.session_manifest_id === manifestRow.session_manifest_id
    && sessionRow.manifest_digest === manifestRow.digest
    && sessionRow.lease_id === leaseRow.lease_id
    && manifestContextMeta?.evaluationRunId === EVAL_RUN_ID
    && manifestContextMeta?.verificationDigest === VERIFICATION_DIGEST,
  );
  record('positive-traceability', '可追溯：sessionId / sessionManifestId / manifestDigest / leaseId / E-01 Decision / evaluationRunId / verificationDigest 可互相关联', traceabilityOk ? 'PASS' : 'FAIL', {
    session: sessionRow,
    manifest: manifestRow
      ? { session_manifest_id: manifestRow.session_manifest_id, digest: manifestRow.digest, schema_version: manifestRow.schema_version, status: manifestRow.status, signing_key_id: manifestRow.signing_key_id }
      : null,
    lease: leaseRow,
    readyEvidence: dbEvidenceRow
      ? { evidence_row_id: dbEvidenceRow.evidence_row_id, status: dbEvidenceRow.status, computed_result: dbEvidenceRow.computed_result, error_code: dbEvidenceRow.error_code, stepsAllPassed: evidenceStepsAllPassed }
      : null,
    e01Decision,
    manifestContextMeta,
    taskRun: {
      applicable: false,
      reason: 'CONTEXT 引用登记/Ready 不创建 TaskRun；隔离 LAB 未创建 TaskRun（TaskRun 联调不在 item 117 范围，NOT RUN）',
    },
  });

  // 8) 治理面负向：空 / 空白 evaluationRunId
  const govNegEmpty = negativeResults.filter((item) => item.id === 'empty-evaluationRunId' || item.id === 'whitespace-evaluationRunId');
  const govEmptyOk = govNegEmpty.length === 2 && govNegEmpty.every((item) => item.pass) && sessionCountAfterNeg === sessionCountBeforeNeg;
  record('negative-governance-empty-evaluationRunId', '负向（治理面真实 HTTP）：空/空白 evaluationRunId → 422 MF_INVALID_CONTEXT_ENTRY，且不落会话行', govEmptyOk ? 'PASS' : 'FAIL', {
    cases: govNegEmpty,
    sessionCountBeforeNeg,
    sessionCountAfterNeg,
  });

  // 9) 节点负向：空 / 空白 evaluationRunId
  const nodeNegEmpty = ['node-empty-evaluationRunId', 'node-whitespace-evaluationRunId'].map(nodeCheck);
  const nodeEmptyOk = nodeNegEmpty.length === 2 && nodeNegEmpty.every((item) => item?.pass === true && item?.observed?.code === 'MF_INVALID_CONTEXT_ENTRY');
  record('negative-node-empty-evaluationRunId', '负向（node-agent 代码）：空/空白 evaluationRunId → MF_INVALID_CONTEXT_ENTRY（与治理面一致）', nodeEmptyOk ? 'PASS' : 'FAIL', {
    cases: nodeNegEmpty,
    governanceObservedCodes: govNegEmpty.map((item) => `${item.id}:${item.status}/${item.errorCode}`),
  });

  // 10) 非法 verificationDigest
  const govBadDigest = negativeResults.find((item) => item.id === 'bad-verificationDigest');
  const nodeBadDigest = ['node-bad-verificationDigest', 'node-uppercase-verificationDigest'].map(nodeCheck);
  const badDigestOk = govBadDigest?.pass === true
    && nodeBadDigest.every((item) => item?.pass === true && item?.observed?.code === 'MF_BAD_DIGEST');
  record('negative-bad-verificationDigest', '负向：非法 verificationDigest → MF_BAD_DIGEST（治理面 HTTP 与 node-agent 代码一致）', badDigestOk ? 'PASS' : 'FAIL', {
    governance: govBadDigest,
    node: nodeBadDigest,
  });

  // 11) 未知键不注入 + 禁止正文键
  const nodeForbidden = nodeCheck('node-forbidden-body-key');
  const unknownKeyNegativeOk = governanceDroppedUnknownKey
    && nodeUnknownKeyCheck?.pass === true
    && nodeForbidden?.pass === true
    && !Object.prototype.hasOwnProperty.call(nodeLoadedContext?.reference?.metadata ?? {}, 'unknownKey');
  record('negative-unknown-keys-not-injected', '负向：未知键不注入（治理面 + 节点）；禁止正文键（content）在节点侧被拒绝', unknownKeyNegativeOk ? 'PASS' : 'FAIL', {
    governanceReleaseContextMeta: releaseContextMeta,
    governanceSessionContextMeta: manifestContextMeta,
    nodeUnknownKeyCheck,
    nodeForbidden,
  });

  // 12) 8KiB metadata 上限负向
  const oversizeOk = nodeOversizeCheck?.pass === true && governanceOversize?.pass === true;
  record('negative-oversize-metadata-8kib', '负向：CONTEXT metadata >8KiB → 治理面 HTTP 与节点侧均 MF_INVALID_ENTRY', oversizeOk ? 'PASS' : 'FAIL', {
    node: nodeOversizeCheck,
    governance: governanceOversize,
  });

  // 13) 隔离 DB 写入/读回
  const dbReadOk = Boolean(
    sessionRow
    && sessionRow.status === 'READY'
    && leaseRow?.status === 'ACTIVE'
    && dbEvidenceRow?.status === 'READY'
    && e01Decision?.decision === 'ALLOW'
    && evidenceStepsAllPassed
    && state.postgresVersion,
  );
  record('isolated-db-write-read', '隔离 DB 写入/读回：会话 READY、Lease ACTIVE、Ready 证据 READY（11 步通过）、E-01 Decision ALLOW；结果可读回', dbReadOk ? 'PASS' : 'FAIL', {
    databaseMode: state.databaseMode,
    postgresVersion: state.postgresVersion,
    pg16Docker: state.pg16Docker,
    session: sessionRow,
    lease: leaseRow,
    readyEvidenceStatus: dbEvidenceRow?.status ?? null,
    readyEvidenceStepsAllPassed: evidenceStepsAllPassed,
    e01Decision,
    negativeCasesCreatedNoSession: sessionCountAfterNeg === sessionCountBeforeNeg,
  });

  // 14) node 回归测试 + 静态检查
  const nodeTestsOk = nodeTestSummary.status === 'PASS' && (nodeTestSummary.fail ?? 0) === 0;
  record('regression-node-tests', 'node-agent 回归：knowledge-reference / session-manifest / session-ready 测试通过', nodeTestsOk ? 'PASS' : 'FAIL', nodeTestSummary);

  const staticChecksOk = nodeChecksStatic.every((item) => item.pass) && gitDiffCheck.ok;
  record('static-checks', '静态检查：node --check（LAB 脚本 + node-agent 变更相关文件）与 git diff --check', staticChecksOk ? 'PASS' : 'FAIL', {
    nodeCheck: nodeChecksStatic,
    gitDiffCheck: gitDiffCheck.ok ? { exitCode: 0, output: gitDiffCheck.stdout } : gitDiffCheck,
    gitStatus: gitStatus.ok ? gitStatus.stdout.split(/\r?\n/).filter(Boolean).slice(0, 40) : gitStatus,
    note: 'git diff --check 只覆盖已跟踪文件的差异；未跟踪新增文件由提交前人工/CI 复核',
  });

  // 15) NOT RUN 边界（逐项）
  record('notrun-real-production-node', 'NOT RUN：真实生产节点（node.win.1 等）与生产网络/DB/SSH', 'NOT RUN', {
    reason: '无 Owner 对生产节点升级的授权；本 LAB 不接触 node.win.1、不尝试生产主机或 SSH；仅 127.0.0.1 隔离环境。',
  });
  record('notrun-real-mtls-rit-external-node', 'NOT RUN：真实 mTLS 握手 / 外部 RIT 节点证书 / 生产 CA', 'NOT RUN', {
    reason: 'node 身份由本地代理注入 X-Client-Cert-Fingerprint（等价生产 Caddy mTLS 终止路径的替身），非真实 mTLS 握手；无外部 RIT 节点/证书。',
  });
  record('notrun-real-engine-ragflow-contextforge', 'NOT RUN：真实引擎 RAGFlow / ContextForge', 'NOT RUN', {
    reason: '真实引擎未确认/不可用；CONTEXT 验证使用隔离夹具 metadata（verificationDigest/evaluationRunId），不调用真实引擎。',
  });
  record('notrun-real-external-qms-erp', 'NOT RUN：真实外部 QMS / ERP（外部 HTTP/网络）', 'NOT RUN', {
    reason: '未配置外部端点/凭据；本 LAB 不发起外部 QMS/ERP 调用。',
  });
  if (state.pg16Docker.status === 'PASS') {
    record('pg16-docker', 'Docker PostgreSQL 16 重跑', 'PASS', { detail: state.pg16Docker.detail });
  } else {
    record('notrun-pg16-docker', 'NOT RUN：Docker PostgreSQL 16 重跑', 'NOT RUN', {
      reason: state.pg16Docker.detail,
      fallbackUsed: `${state.databaseMode} / ${state.postgresVersion}`,
    });
  }
  record('notrun-full-node-agent-daemon-dsh', 'NOT RUN：完整 node-agent daemon main() / DSH 激活 / 真实 PEP 激活证据', 'NOT RUN', {
    reason: '隔离环境无 DSH CLI/签名 Artifact 激活流程；node-agent-host.mjs 运行 node-agent 生产会话协议装配（createNodeSessionProtocol + session-client/loader/ready + transport），PEP 激活证据由 LAB 注入并明示。',
  });
  record('notrun-market-admission-m4', 'NOT RUN / 不声称：M4 PASS、生产准入、item 182、MARKET 开启', 'NOT RUN', {
    reason: '本证据仅覆盖 item 117 隔离 LAB（CONTEXT node metadata 回显与负向）；MARKET_* 保持未开启，AUTHZ_PEP_MODE 未设置，不声称 M4 PASS/准入/item 182 验证。',
  });

  const counts = {
    pass: results.filter((item) => item.verdict === 'PASS').length,
    fail: results.filter((item) => item.verdict === 'FAIL').length,
    notRun: results.filter((item) => item.verdict === 'NOT RUN').length,
  };
  const defects = results
    .filter((item) => item.verdict === 'FAIL')
    .map((item) => ({ id: item.id, title: item.title }));
  const observations = [
    `node-agent 主线的 NODE_CAPABILITIES 常量为 ontology.artifact.v1 + knowledge.reference.v1（node-agent/node-agent.mjs:218），未声明 context.provider.v1；本隔离 LAB 按既有治理测试夹具做法在 node.capabilities 夹具行声明 context.provider.v1（仅隔离数据，不改产品代码/不伪造心跳）。真实节点升级时需 Owner/A/C 明确 CAPABILITY 声明口径。`,
    'node-agent-host.mjs 以真实生产 createNodeSessionProtocol 装配并走真实治理 HTTP，但未运行 daemon main()/DSH 激活；Ready pep 证据由 LAB 注入（证据中明示 pepEvidenceInjectedByLab=true）；完整 daemon/DSH 联调 NOT RUN。',
    '节点身份使用 X-Client-Cert-Fingerprint 本地代理头（生产 Caddy mTLS 终止路径的替身），未执行真实 TLS/mTLS 握手；真实 mTLS/RIT NOT RUN。',
  ];
  const summary = {
    item: 'item 117 / M4-B3 isolated lab (B side)',
    generatedAt: new Date().toISOString(),
    isolation: 'isolated-lab-nonproduction',
    environment: envSummary,
    nodeChecks,
    negativeCases: negativeResults,
    results,
    counts,
    defects,
    observations,
    claims: {
      m4Pass: false,
      admission: false,
      item182Verified: false,
      marketOpen: false,
      authzPepModeUnset: !('AUTHZ_PEP_MODE' in process.env),
    },
  };
  writeEvidence(summary);
  console.log(JSON.stringify(counts));
  if (counts.fail > 0) process.exitCode = 1;
}

let exitCode = 0;
try {
  await main();
} catch (error) {
  exitCode = 1;
  console.error(`[item117-lab] fatal: ${error?.stack ?? error}`);
  record('lab-fatal', 'LAB 运行异常', 'FAIL', { error: String(error?.message ?? error).slice(0, 800) });
  try { writeEvidence({
    item: 'item 117 / M4-B3 isolated lab (B side)',
    generatedAt: new Date().toISOString(),
    isolation: 'isolated-lab-nonproduction',
    fatal: String(error?.message ?? error),
    results,
    counts: { pass: results.filter((item) => item.verdict === 'PASS').length, fail: results.filter((item) => item.verdict === 'FAIL').length, notRun: results.filter((item) => item.verdict === 'NOT RUN').length },
    defects: [{ id: 'lab-fatal', title: 'LAB 运行异常' }],
    claims: { m4Pass: false, admission: false, item182Verified: false, marketOpen: false },
  }); } catch { /* ignore */ }
} finally {
  try { await state.proxy?.close(); } catch { /* ignore */ }
  try { await state.app?.close(); } catch { /* ignore */ }
  try { await state.pool?.end(); } catch { /* ignore */ }
  try { await state.client?.end(); } catch { /* ignore */ }
  try { await state.epg?.stop(); } catch { /* ignore */ }
  if (state.dockerContainer) {
    try { runDocker(['rm', '-f', state.dockerContainer], 30000); } catch { /* ignore */ }
  }
  try { rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* ignore */ }
}
if (exitCode !== 0 && process.exitCode === undefined) process.exitCode = exitCode;
