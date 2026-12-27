// item 94 ① / item 200：非生产隔离 PostgreSQL 账号分离与 eaagp_app 运行池 42501 误伤演练。
//
// 范围与边界：
//   - 仅本地一次性隔离库：优先 Docker postgres:16.16（钉住 tag，拒绝浮动 postgres:16；
//     记录 item 137 的 index digest，本文件不主动 pull、不把未拉取写成已验证）。
//     Docker 不可用时用 governance 内嵌 PostgreSQL 18.4，并把 PG16-Docker 如实记录为 NOT RUN。
//   - 迁移账号 mfg（表所有者/超级用户）与运行账号 eaagp_app（非所有者/非超级用户）分离演练：
//     迁移用 mfg 执行 governance/scripts/migrate-up.mjs；演练期间仅在本隔离库为 eaagp_app 临时打开
//     LOGIN 并设置随机临时口令（只在内存中，不写仓库、不打印、不入证据），随后用一个真实 pg.Pool
//     以 eaagp_app 登录并执行运行期读写，检查正常路径没有 42501 误伤、预期收紧仍为 42501。
//   - item 80 条件③：v72 撤权之后，以 eaagp_app 执行 hard 边路径的
//     SELECT id FROM asset_version FOR UPDATE、允许的投影列 UPDATE、asset_dependencies INSERT
//     与审计 INSERT，确认无 42501 误伤；内容列 UPDATE / DELETE 仍须 42501。
//     不 GRANT、不关闭 RLS、不把 mfg 所有者绕过计为通过。
//   - 每次演练使用独立 run 目录（默认 <本目录>/.tmp/run-<pid>-<id>）。只删除带本 run
//     marker 的子目录，不删除 .tmp 父目录、不删除兄弟目录、不复用非空 PGDATA。
//   - 不改产品代码/迁移/配置/开关；不连接生产、不读生产凭据/dump；不写密码/token 到仓库或输出。
//   - 反向复核：同时以外部隔离库 URL 跑既有 governance/test/gapa-r2-02-audit-revoke.test.mjs
//     （覆盖 v75 全部 26 张审计/追加表的 INSERT 与 42501 拒绝），并跑 26×3 拒绝探针。
//
// 运行（仓库根目录；需 governance/node_modules 已安装）：
//   node .tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs
// 可选环境变量：
//   ITEM94_SKIP_EXISTING_AUDIT_TEST=1  跳过既有审计表回归子进程
//   ITEM94_TEMP_ROOT=<绝对路径>        临时父目录（只创建唯一子目录；从不删除该父目录）
//   ITEM94_PGDATA=<run 目录内的绝对路径>  仅允许本次 run 目录下的新 pgdata，拒绝共享集群
//   ITEM94_PG_IMAGE=postgres:16.16     可选 tag 或 postgres:16.16@sha256:<64>；拒绝 postgres:16
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ITEM80_COLUMN_PRIV_SQL,
  ITEM80_CONTENT_UPDATE_SQL,
  ITEM80_DELETE_SQL,
  ITEM80_FOR_UPDATE_SQL,
  ITEM80_INSERT_SQL,
  ITEM80_LOCK_KEY,
  ITEM80_PROJECTION_UPDATE_SQL,
  ITEM80_READ_SQL,
  ITEM80_RLS_SQL,
  ITEM80_SCHEMA_UPDATE_SQL,
  ITEM80_TABLE_PRIV_SQL,
  PG16_IMAGE_TAG,
  PG16_PIN_BASIS,
  PG16_RECORDED_INDEX_DIGEST,
  cleanupRunDirectory,
  planRunDirectory,
  prepareRunDirectory,
  resolvePgDataDir,
  resolvePgImage,
} from './drill-guards.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const GOV = join(ROOT, 'governance');
const EVIDENCE = join(HERE, 'evidence');
const href = (path) => pathToFileURL(path).href;

const DB = 'mfg_item94_drill';
const AUDIT_TEST_DB = 'mfg_item94_audit_regression';
const PG_USER = 'mfg';
const TENANT = 'tenant-item94';
const APP_ROLE = 'eaagp_app';
const ISOLATION_MARKER = 'item94-phase1-isolated-lab-nonproduction';

const REVOKED_TABLES = [
  'asset_audit_event',
  'asset_lifecycle_event',
  'audit_event',
  'audit_checkpoint',
  'erp_audit_event',
  'runtime_audit_event',
  'authorization_decisions',
  'authz_log',
  'run_ledger',
  'approval_decisions',
  'gate_decisions',
  'sec_resource_revocation_decision',
  'flt_resource_access_event',
  'flt_resource_attestation',
  'knowledge_index_build_event',
  'legacy_asset_version_map',
  'role_definition_revision',
  'schema_imports',
  'ontology_imports',
  'ontology_mapping_reviews',
  'lease_quarantine',
  'outbox_deliveries',
  'market_ready_evidence',
  'normalized_run_event',
  'artifact_release_pointer',
  'candidate_regression_evidence',
];
const ASSET_VERSION_CONTENT_COLUMNS = [
  'schema', 'deps', 'acl', 'source', 'content_digest',
  'compiled_digest', 'source_digest', 'asset_type_code', 'type_schema_version',
];
const ASSET_VERSION_PROJECTION_COLUMNS = [
  'status', 'lifecycle_state', 'lifecycle_state_at', 'eval_status', 'approval_id',
  'replaced_by_version_id', 'deprecated_at', 'deprecated_by', 'deprecation_reason',
  'lifecycle_revision',
];
const SKILL_UPDATE_COLUMNS = [
  'id', 'name', 'description', 'when_to_use', 'content',
  'version', 'source_run_id', 'status', 'updated_at',
];

const results = [];
const logLines = [];
const state = {
  app: null,
  mfgClient: null,
  appPool: null,
  epg: null,
  dockerContainer: null,
  dockerMode: false,
  pg16Docker: { status: 'NOT RUN', detail: 'not attempted' },
  tempPlan: null,
  databaseMode: null,
  postgresVersion: null,
  port: null,
  bootstrapPasswordGenerated: false,
  appPasswordGenerated: false,
  currentStep: null,
};

function sanitizeText(value) {
  return String(value ?? '')
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://[redacted]')
    .replace(/(password\s*[=:]\s*)[^\s,;'"]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
}

function redact(value, key = '') {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => redact(item, key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [childKey, child] of Object.entries(value)) {
      if (typeof child === 'string' && /password|secret|token|credential|authorization|cookie/i.test(childKey)) {
        out[childKey] = '[redacted]';
      } else {
        out[childKey] = redact(child, childKey);
      }
    }
    return out;
  }
  if (typeof value === 'string') return sanitizeText(value.length > 4000 ? `${value.slice(0, 240)}…[truncated ${value.length}]` : value);
  return value;
}

function log(line) {
  const clean = sanitizeText(line);
  logLines.push(clean);
  console.log(clean);
}

function record(id, title, verdict, detail = {}) {
  const safeDetail = redact(detail);
  results.push({ id, title, verdict, ...safeDetail });
  log(`[${verdict}] ${id} ${title}`);
  return verdict;
}

function counts() {
  return {
    pass: results.filter((item) => item.verdict === 'PASS').length,
    fail: results.filter((item) => item.verdict === 'FAIL').length,
    notRun: results.filter((item) => item.verdict === 'NOT RUN').length,
  };
}

function writeEvidence(summary, report) {
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, 'results.json'), `${JSON.stringify(redact(summary), null, 2)}\n`, 'utf8');
  writeFileSync(join(HERE, 'report.md'), report, 'utf8');
  writeFileSync(join(EVIDENCE, 'run-stdout.txt'), `${logLines.join('\n')}\n`, 'utf8');
}

function renderReport(summary) {
  const lines = [];
  lines.push('# item 94 ① 非生产隔离 PG 账号分离与 eaagp_app 运行池演练报告');
  lines.push('');
  lines.push(`- 生成时间：${summary.generatedAt}`);
  lines.push(`- 隔离标记：\`${summary.isolationMarker}\`（仅本地隔离库；不连接生产、不读生产凭据/dump）`);
  lines.push(`- 数据库模式：${summary.database.mode}；服务端：${summary.database.serverVersion ?? 'n/a'}`);
  lines.push(`- PG16-Docker：**${summary.pg16Docker.status}**${summary.pg16Docker.detail ? `（${summary.pg16Docker.detail}）` : ''}`);
  lines.push(`- 结论计数：PASS ${summary.counts.pass} / FAIL ${summary.counts.fail} / NOT RUN ${summary.counts.notRun}`);
  lines.push('');
  lines.push('| id | verdict | title |');
  lines.push('|---|---|---|');
  for (const item of summary.results) {
    lines.push(`| ${item.id} | ${item.verdict} | ${String(item.title).replace(/\|/g, '/')} |`);
  }
  lines.push('');
  lines.push('## 边界与不声称');
  lines.push('');
  lines.push('- 不改产品代码、不改迁移文本、不改部署配置/开关；仅新增 `.tasks/in-progress/ITEM-94-PHASE1-DRILL/` 脚本与证据及 `docs/ops/` 文档。');
  lines.push('- 不连接生产、未读取生产凭据或 dump；未在生产执行任何 SQL/切换/回滚。');
  lines.push('- 生产 phase ②（`eaagp_app` 启用 LOGIN、切换运行时连接、秒级回滚生产演练）保持 **NOT RUN**，须 Owner 另行批准。');
  lines.push('- 演练库中的临时登录口令仅为隔离演练在内存中随机生成，不写仓库、不打印、不入证据；生产角色仍为迁移器创建的 `NOLOGIN`、无口令。');
  lines.push('- 本报告不构成生产准入、不构成生产恢复/回滚演练结论；未执行项均标 NOT RUN。');
  lines.push('');
  lines.push('## 边界外 / NOT RUN 清单');
  lines.push('');
  for (const item of summary.notRunItems) {
    lines.push(`- **${item.id}**：${item.reason}`);
  }
  lines.push('');
  lines.push('完整脱敏结构化结果见 `evidence/results.json`；运行日志见 `evidence/run-stdout.txt`。');
  lines.push('');
  return lines.join('\n');
}

function failPrereq(reason, details = {}) {
  const summary = baseSummary({
    prerequisiteError: { reason, ...details },
  });
  record('prerequisites', `隔离演练前置条件：${reason}`, 'FAIL', details);
  summary.results = results;
  summary.counts = counts();
  writeEvidence(summary, renderReport(summary));
  console.error(`[item94-drill] PREREQUISITE FAILED: ${reason}`);
  process.exit(2);
}

function baseSummary(extra = {}) {
  const notRunItems = [
    { id: 'pg16-docker', reason: state.pg16Docker.status === 'NOT RUN' ? state.pg16Docker.detail : 'Docker PG16 已执行' },
    { id: 'production-phase2-switch-rollback', reason: '生产 phase ②（eaagp_app LOGIN、运行时切换与秒级回滚生产演练）未获授权且禁止在本任务执行' },
    { id: 'production-pg16-42501-check', reason: '未连接生产、未读取生产凭据/dump，生产 42501 检查与切换均 NOT RUN' },
    { id: 'docker-container-recreate-timing', reason: '本机 Docker daemon 不可用，生产/容器级 L3 切换与回滚耗时未实测' },
    { id: 'full-npm-test', reason: '本 PR 仅新增演练脚本/证据/文档，不改产品代码；全量 npm test 未在本机运行（由 CI 判定）' },
  ].filter((item) => !(item.id === 'pg16-docker' && state.pg16Docker.status === 'PASS'));
  return {
    item: 'item 94 ① / item 200 phase 1 isolated account-separation drill',
    generatedAt: new Date().toISOString(),
    isolationMarker: ISOLATION_MARKER,
    database: {
      mode: state.databaseMode,
      serverVersion: state.postgresVersion,
      host: '127.0.0.1',
      port: state.port,
      productionConnected: false,
      productionCredentialsRead: false,
    },
    pg16Docker: state.pg16Docker,
    counts: counts(),
    results,
    notRunItems,
    claims: {
      productionChanged: false,
      productCodeChanged: false,
      migrationsChanged: false,
      configChanged: false,
      switchesChanged: false,
      phase2ProductionRun: false,
    },
    ...extra,
  };
}

function sanitizeAndPrepareEnv() {
  if (process.env.DEPLOYMENT_ENV === 'production' || process.env.NODE_ENV === 'production') {
    failPrereq('refusing to run isolated drill with production markers (DEPLOYMENT_ENV/NODE_ENV=production)');
  }
  if (process.env.ITEM94_TARGET && process.env.ITEM94_TARGET !== 'isolated-lab') {
    failPrereq(`ITEM94_TARGET=${process.env.ITEM94_TARGET} is not isolated-lab`);
  }
  const cleared = [];
  for (const key of Object.keys(process.env)) {
    if (/^(DATABASE_URL|MIGRATION_DATABASE_URL|POSTGRES_PASSWORD|PGPASSWORD|PGUSER|PGHOST|PGPORT|PGDATABASE|ITEM110_AUDIT_DATABASE_URL|ITEM110_AUDIT_PGDATA|AUTHZ_PEP_MODE|MARKET_|GIT_CONFIG_COUNT|GIT_CONFIG_KEY_\d+|GIT_CONFIG_VALUE_\d+)/.test(key)) {
      delete process.env[key];
      cleared.push(key);
    }
  }
  process.env.NODE_ENV = 'test';
  process.env.DEPLOYMENT_ENV = 'lab';
  process.env.AUTH_DISABLED = 'false';
  process.env.ITEM94_DRILL_MARKER = ISOLATION_MARKER;
  delete process.env.AUTHZ_PEP_MODE;
  if (Object.keys(process.env).some((key) => key.startsWith('MARKET_'))) {
    failPrereq('MARKET_* must stay unset during isolated drill');
  }
  return { clearedEnvKeys: cleared.sort() };
}

function childBaseEnv() {
  const allow = [
    'PATH', 'SystemRoot', 'SystemDrive', 'ComSpec', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA',
    'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
    'WINDIR', 'ProgramFiles', 'ProgramData', 'CommonProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles(x86)',
  ];
  const env = {};
  for (const key of allow) if (process.env[key] !== undefined) env[key] = process.env[key];
  env.NODE_ENV = 'test';
  env.DEPLOYMENT_ENV = 'lab';
  env.ITEM94_DRILL_MARKER = ISOLATION_MARKER;
  return env;
}

function runDocker(args, timeout = 120000) {
  const res = spawnSync('docker', args, { encoding: 'utf8', timeout });
  const errText = res.error
    ? (res.error.message ?? String(res.error))
    : sanitizeText(res.stderr ?? '');
  return {
    ok: !res.error && res.status === 0,
    status: res.status ?? null,
    stdout: sanitizeText(res.stdout ?? ''),
    stderr: errText,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function imagePinDetail() {
  const image = resolvePgImage(process.env.ITEM94_PG_IMAGE || PG16_IMAGE_TAG);
  return {
    image,
    pin: image.includes('@sha256:') ? 'tag-and-digest' : 'tag',
    recordedIndexDigest: PG16_RECORDED_INDEX_DIGEST,
    pinBasis: PG16_PIN_BASIS,
    registryPull: 'not invoked',
  };
}

async function labPort(freePort) {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const port = await freePort();
    if (port !== 5432) return port;
  }
  throw new Error('could not allocate an isolated lab port other than 5432');
}

async function maybeDockerPg16(Client, freePort) {
  const image = resolvePgImage(process.env.ITEM94_PG_IMAGE || PG16_IMAGE_TAG);
  const info = runDocker(['info', '--format', '{{.ServerVersion}}'], 15000);
  if (!info.ok) {
    const reason = (info.stderr || info.stdout || `docker info exited ${info.status}`).split(/\r?\n/)[0].slice(0, 240);
    return { status: 'NOT RUN', detail: `Docker daemon unavailable in this environment: ${reason}` };
  }
  const port = await labPort(freePort);
  const containerName = `item94-drill-pg16-${process.pid}-${randomUUID().slice(0, 6)}`;
  const bootstrapPassword = randomBytes(24).toString('base64url');
  state.bootstrapPasswordGenerated = true;
  try {
    const started = runDocker([
      'run', '-d', '--name', containerName,
      '-e', `POSTGRES_USER=${PG_USER}`, '-e', `POSTGRES_PASSWORD=${bootstrapPassword}`,
      '-e', 'POSTGRES_DB=postgres',
      '-p', `127.0.0.1:${port}:5432`, image,
    ], 180000);
    if (!started.ok) throw new Error(started.stderr || `docker run exited ${started.status}`);
    state.dockerContainer = containerName;
    state.dockerMode = true;
    const deadline = Date.now() + 90000;
    let lastError = null;
    while (Date.now() < deadline) {
      const client = new Client({ host: '127.0.0.1', port, user: PG_USER, password: bootstrapPassword, database: 'postgres' });
      try {
        await client.connect();
        await client.query('SELECT 1');
        await client.query(`CREATE DATABASE ${DB}`);
        await client.query(`CREATE DATABASE ${AUDIT_TEST_DB}`);
        await client.end();
        return {
          status: 'PASS',
          detail: `Docker ${image} container ${containerName} on 127.0.0.1:${port}`,
          container: containerName,
          port,
          serverVersion: info.stdout,
          bootstrapPassword,
        };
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
      state.dockerMode = false;
    }
    return {
      status: 'NOT RUN',
      detail: `Docker PG16 attempt unavailable/failed, falling back to embedded PostgreSQL: ${sanitizeText(error?.message ?? error).slice(0, 300)}`,
    };
  }
}

function ensureRunDirectory() {
  if (state.tempPlan) return state.tempPlan;
  const runId = randomUUID().replace(/-/g, '').slice(0, 12);
  const plan = planRunDirectory({
    here: HERE,
    runId,
    pid: process.pid,
    tempRoot: process.env.ITEM94_TEMP_ROOT,
  });
  prepareRunDirectory(plan);
  state.tempPlan = plan;
  return plan;
}

async function openDatabase({ bootEmbeddedPostgres, freePort, Client }) {
  const plan = ensureRunDirectory();
  const docker = await maybeDockerPg16(Client, freePort);
  state.pg16Docker = { status: docker.status, detail: docker.detail, ...imagePinDetail() };
  if (docker.status === 'PASS') {
    state.databaseMode = `docker-${resolvePgImage(process.env.ITEM94_PG_IMAGE || PG16_IMAGE_TAG)}`;
    state.port = docker.port;
    return { host: '127.0.0.1', port: docker.port, user: PG_USER, password: docker.bootstrapPassword, database: DB };
  }
  const pgDir = resolvePgDataDir(plan.runDir, process.env.ITEM94_PGDATA);
  const bootstrapPassword = randomBytes(24).toString('base64url');
  state.bootstrapPasswordGenerated = true;
  let epg;
  const options = {
    databaseDir: pgDir,
    user: PG_USER,
    password: bootstrapPassword,
    port: await labPort(freePort),
    persistent: false,
    onLog: () => {},
  };
  try {
    epg = await bootEmbeddedPostgres({ ...options, initdbFlags: ['--locale=C', '--encoding=UTF8'] });
  } catch (error) {
    const detail = String(error?.message ?? error);
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    epg = await bootEmbeddedPostgres({
      ...options,
      databaseDir: `${pgDir}-sqlascii`,
      port: await labPort(freePort),
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  state.epg = epg;
  await epg.createDatabase(DB);
  await epg.createDatabase(AUDIT_TEST_DB);
  state.databaseMode = 'embedded-postgres';
  state.port = epg.options.port;
  return { host: '127.0.0.1', port: epg.options.port, user: PG_USER, password: bootstrapPassword, database: DB };
}

function urlFor(config, database = config.database) {
  return `postgres://${encodeURIComponent(config.user)}:${encodeURIComponent(config.password)}@${config.host}:${config.port}/${database}`;
}

function runMigrate(config) {
  const res = spawnSync(process.execPath, [join(GOV, 'scripts', 'migrate-up.mjs')], {
    cwd: GOV,
    encoding: 'utf8',
    timeout: 180000,
    env: { ...childBaseEnv(), DATABASE_URL: urlFor(config) },
  });
  const out = sanitizeText(`${res.stdout ?? ''} ${res.stderr ?? ''}`);
  const match = out.match(/applied=(\d+)\s+skipped=(\d+)\s+total=(\d+)/);
  return {
    ok: !res.error && res.status === 0 && Boolean(match),
    status: res.status ?? null,
    applied: match ? Number(match[1]) : null,
    skipped: match ? Number(match[2]) : null,
    total: match ? Number(match[3]) : null,
    summary: out.slice(-500),
  };
}

async function expectSqlState(queryable, sql, params, expectedCode, wrapTransaction = true) {
  const client = typeof queryable.connect === 'function' ? await queryable.connect() : queryable;
  let caught = null;
  let result = null;
  try {
    if (wrapTransaction) await client.query('BEGIN');
    try {
      result = await client.query(sql, params);
    } catch (error) {
      caught = error;
    } finally {
      if (wrapTransaction) await client.query('ROLLBACK').catch(() => {});
    }
  } finally {
    if (client !== queryable) client.release();
  }
  if (expectedCode === null) {
    if (caught) throw caught;
    return { ok: true, rowCount: result?.rowCount ?? null };
  }
  if (!caught) throw new Error(`expected SQLSTATE ${expectedCode} but statement succeeded: ${sql}`);
  if (caught.code !== expectedCode) {
    throw new Error(`expected SQLSTATE ${expectedCode} but got ${caught.code ?? 'n/a'}: ${caught.message}`);
  }
  return { ok: true, code: caught.code };
}

async function runCheck(id, title, fn) {
  try {
    const detail = (await fn()) ?? {};
    record(id, title, 'PASS', detail);
    return { ok: true, detail };
  } catch (error) {
    record(id, title, 'FAIL', { error: sanitizeText(error?.message ?? String(error)) });
    return { ok: false, error };
  }
}

async function main() {
  const envInfo = sanitizeAndPrepareEnv();

  // 依赖检查（fail-closed）
  for (const [label, probe] of [
    ['tsx', join(GOV, 'node_modules', 'tsx', 'dist', 'esm', 'api', 'index.mjs')],
    ['pg', join(GOV, 'node_modules', 'pg', 'package.json')],
    ['embedded-postgres', join(GOV, 'node_modules', 'embedded-postgres', 'package.json')],
  ]) {
    if (!existsSync(probe)) failPrereq(`missing dependency ${label}; run npm install in governance/`);
  }

  // 注册 tsx loader 后动态加载运行时模块
  const tsxApi = await import(href(join(GOV, 'node_modules', 'tsx', 'dist', 'esm', 'api', 'index.mjs')));
  if (typeof tsxApi.register === 'function') tsxApi.register();
  const requireFromGov = createRequire(join(GOV, 'package.json'));
  const pg = requireFromGov('pg');
  const { Client, Pool } = pg;
  const { bootEmbeddedPostgres, freePort } = await import(href(join(GOV, 'test', 'embedded-pg-lifecycle.mjs')));
  const { migrations } = await import(href(join(GOV, 'db', 'migrations.mjs')));
  const { appendAssetAuditEvent } = await import(href(join(GOV, 'src', 'assets', 'audit-service.ts')));
  const { recordLifecycleEvent } = await import(href(join(GOV, 'src', 'asset-lifecycle.ts')));
  const { relayOutboxOnce } = await import(href(join(GOV, 'src', 'outbox.ts')));

  let dbConfig;
  try {
    dbConfig = await openDatabase({ bootEmbeddedPostgres, freePort, Client });
  } catch (error) {
    failPrereq(`cannot start isolated PostgreSQL: ${sanitizeText(error?.message ?? error)}`);
  }

  let commitSha = null;
  try {
    const gitHead = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', timeout: 20000 });
    if (!gitHead.error && gitHead.status === 0) commitSha = String(gitHead.stdout ?? '').trim();
  } catch { /* best effort */ }

  state.mfgClient = new Client(dbConfig);
  await state.mfgClient.connect();
  const mfgClient = state.mfgClient;
  const serverVersion = (await mfgClient.query('SELECT version() AS v')).rows[0].v;
  state.postgresVersion = sanitizeText(serverVersion);
  const databaseName = (await mfgClient.query('SELECT current_database() AS d')).rows[0].d;
  const migrationIdentity = (await mfgClient.query(
    `SELECT current_user AS u, session_user AS s, r.rolsuper
       FROM pg_roles r WHERE r.rolname = current_user`,
  )).rows[0];

  record('environment', '隔离环境：仅本地一次性数据库，无生产连接/生产凭据', 'PASS', {
    clearedEnvKeys: envInfo.clearedEnvKeys,
    isolationMarker: ISOLATION_MARKER,
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    commitSha,
  });
  record(
    'pg16-docker',
    state.pg16Docker.status === 'PASS' ? `Docker ${state.pg16Docker.image} 隔离演练环境` : `Docker ${state.pg16Docker.image} 演练（NOT RUN，回退到内嵌 PostgreSQL 18.4）`,
    state.pg16Docker.status,
    {
      detail: state.pg16Docker.detail,
      image: state.pg16Docker.image,
      pin: state.pg16Docker.pin,
      recordedIndexDigest: state.pg16Docker.recordedIndexDigest,
      registryPull: state.pg16Docker.registryPull,
    },
  );
  if (state.databaseMode === 'embedded-postgres') {
    record('embedded-pg-18.4', '内嵌 PostgreSQL 18.4 隔离实例启动（Docker PG16 不可用时的既定回退）', 'PASS', {
      mode: state.databaseMode,
      version: state.postgresVersion,
    });
  } else {
    record('embedded-pg-18.4', '内嵌 PostgreSQL 18.4 回退未使用（Docker PG16 可用）', 'NOT RUN', {
      reason: `Docker ${state.pg16Docker.image} was available and used`,
    });
  }

  if (process.env.ITEM94_SKIP_EXISTING_AUDIT_TEST !== '1') {
    await runCheck('existing-audit-regression', '既有 gapa-r2-02-audit-revoke 回归（隔离集群先跑）：26 张审计表 INSERT 全部成功 + 78 次 42501 拒绝', async () => {
      // 该回归要求目标库为空且隔离集群里尚无 eaagp_app 角色（角色是集群级），因此在主库迁移前先在对侧空库跑。
      const auditUrl = urlFor(dbConfig, AUDIT_TEST_DB);
      const res = spawnSync(
        process.execPath,
        ['--import', 'tsx', '--test', 'test/gapa-r2-02-audit-revoke.test.mjs'],
        {
          cwd: GOV,
          encoding: 'utf8',
          timeout: 240000,
          env: {
            ...childBaseEnv(),
            ITEM110_AUDIT_DATABASE_URL: auditUrl,
          },
        },
      );
      const rawOut = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
      const allLines = rawOut.split(/\r?\n/).map((line) => sanitizeText(line)).filter(Boolean);
      const keyLines = allLines
        .filter((line) => line.startsWith('ITEM110 ') || /pass \d+|fail \d+/.test(line));
      if (res.error || res.status !== 0) {
        throw new Error(`existing audit regression failed status=${res.status ?? 'n/a'}: ${allLines.slice(-12).join(' | ')}`);
      }
      if (!rawOut.includes('ITEM110 INSERT ok=26') || !rawOut.includes('42501 denial probes=78')) {
        throw new Error('existing audit regression output missing expected counts');
      }
      return {
        command: 'node --import tsx --test test/gapa-r2-02-audit-revoke.test.mjs (ITEM110_AUDIT_DATABASE_URL=<isolated>)',
        status: res.status,
        keyLines: keyLines.slice(0, 20),
      };
    });
  } else {
    record('existing-audit-regression', '既有 gapa-r2-02-audit-revoke 回归（按 ITEM94_SKIP_EXISTING_AUDIT_TEST=1 跳过）', 'NOT RUN', {
      reason: 'skipped by ITEM94_SKIP_EXISTING_AUDIT_TEST=1',
    });
  }

  await runCheck('migration-account', '迁移账号 mfg：所有者/超级用户，独立于运行账号', async () => {
    if (migrationIdentity.u !== 'mfg' || migrationIdentity.s !== 'mfg' || migrationIdentity.rolsuper !== true) {
      throw new Error(`unexpected migration identity ${JSON.stringify(migrationIdentity)}`);
    }
    return {
      currentUser: migrationIdentity.u,
      sessionUser: migrationIdentity.s,
      superuser: migrationIdentity.rolsuper,
      database: databaseName,
      host: '127.0.0.1',
      port: state.port,
      expectedMigrations: migrations.length,
      lastMigration: migrations.at(-1),
    };
  });

  await runCheck('migrations-apply', '以 mfg 执行 migrate-up.mjs：首次应用全部迁移，第二次幂等跳过', async () => {
    const first = runMigrate(dbConfig);
    const second = runMigrate(dbConfig);
    if (!first.ok || !second.ok) {
      throw new Error(`migrate-up failed: first=${first.status}/${first.summary}; second=${second.status}/${second.summary}`);
    }
    if (first.applied !== migrations.length || first.skipped !== 0 || first.total !== migrations.length) {
      throw new Error(`first migrate unexpected applied=${first.applied} skipped=${first.skipped} total=${first.total}`);
    }
    if (second.applied !== 0 || second.skipped !== migrations.length || second.total !== migrations.length) {
      throw new Error(`second migrate unexpected applied=${second.applied} skipped=${second.skipped} total=${second.total}`);
    }
    const sm = (await mfgClient.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n;
    if (sm !== migrations.length) throw new Error(`schema_migrations=${sm} expected ${migrations.length}`);
    return {
      firstRun: `applied=${first.applied} skipped=${first.skipped} total=${first.total}`,
      secondRun: `applied=${second.applied} skipped=${second.skipped} total=${second.total}`,
      schemaMigrations: sm,
      migrationAccount: 'mfg',
    };
  });

  // 检查角色初始状态（迁移器创建：NOLOGIN、无口令、非超级用户、非所有者）
  await runCheck('role-created-nologin', '迁移器确保的 eaagp_app（ensureEaagpAppRole）：NOLOGIN、无口令、非超级用户/建库/建角色/BYPASSRLS', async () => {
    const row = (await mfgClient.query(
      `SELECT rolname, rolsuper, rolcanlogin, rolcreatedb, rolcreaterole, rolbypassrls,
              (rolpassword IS NOT NULL) AS has_password
         FROM pg_authid WHERE rolname = $1`,
      [APP_ROLE],
    )).rows[0];
    if (!row) throw new Error('eaagp_app role missing after migrations');
    const ok = row.rolsuper === false && row.rolcanlogin === false && row.rolcreatedb === false
      && row.rolcreaterole === false && row.rolbypassrls === false && row.has_password === false;
    if (!ok) throw new Error(`unexpected eaagp_app attributes ${JSON.stringify(row)}`);
    return {
      role: APP_ROLE,
      rolsuper: row.rolsuper,
      rolcanlogin: row.rolcanlogin,
      rolcreatedb: row.rolcreatedb,
      rolcreaterole: row.rolcreaterole,
      rolbypassrls: row.rolbypassrls,
      hasPassword: row.has_password,
      createdBy: 'migrations.mjs ensureEaagpAppRole before v72 (same ensure mechanism; role may first be created by the pre-run audit-regression DB on this ephemeral cluster)',
    };
  });

  await runCheck('ownership-separation', '对象所有权分离：eaagp_app 不拥有任何表/序列；表/序列归 mfg；eaagp_app 无 schema CREATE', async () => {
    const ownedByApp = (await mfgClient.query(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public' AND tableowner = $1",
      [APP_ROLE],
    )).rows[0].n;
    const ownedByMfg = (await mfgClient.query(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public' AND tableowner = $1",
      [PG_USER],
    )).rows[0].n;
    const seqByApp = (await mfgClient.query(
      "SELECT count(*)::int AS n FROM pg_sequences WHERE schemaname='public' AND sequenceowner = $1",
      [APP_ROLE],
    )).rows[0].n;
    const schemaPriv = (await mfgClient.query(
      `SELECT has_schema_privilege($1, 'public', 'USAGE') AS usage,
              has_schema_privilege($1, 'public', 'CREATE') AS create`,
      [APP_ROLE],
    )).rows[0];
    const memberships = (await mfgClient.query(
      `SELECT count(*)::int AS n
         FROM pg_auth_members m
         JOIN pg_roles r ON r.oid = m.member
        WHERE r.rolname = $1`,
      [APP_ROLE],
    )).rows[0].n;
    if (ownedByApp !== 0 || seqByApp !== 0) throw new Error(`eaagp_app owns objects: tables=${ownedByApp} sequences=${seqByApp}`);
    if (ownedByMfg === 0) throw new Error('no public tables owned by mfg');
    if (schemaPriv.usage !== true || schemaPriv.create !== false) throw new Error(`unexpected schema privileges ${JSON.stringify(schemaPriv)}`);
    if (memberships !== 0) throw new Error(`eaagp_app has role memberships: ${memberships}`);
    return {
      tablesOwnedByApp: ownedByApp,
      tablesOwnedByMfg: ownedByMfg,
      sequencesOwnedByApp: seqByApp,
      schemaUsage: schemaPriv.usage,
      schemaCreate: schemaPriv.create,
      roleMemberships: memberships,
    };
  });

  await runCheck('acl-matrix', 'v72/v75/v77 权限矩阵：26 张审计/追加表仅 SELECT/INSERT，asset_version/skill 内容列收紧，outbox_events 保留 relay UPDATE', async () => {
    const tableMismatches = [];
    for (const table of REVOKED_TABLES) {
      const p = (await mfgClient.query(
        `SELECT has_table_privilege($1, $2, 'SELECT') AS sel,
                has_table_privilege($1, $2, 'INSERT') AS ins,
                has_table_privilege($1, $2, 'UPDATE') AS upd,
                has_table_privilege($1, $2, 'DELETE') AS del,
                has_table_privilege($1, $2, 'TRUNCATE') AS tru`,
        [APP_ROLE, `public.${table}`],
      )).rows[0];
      if (!(p.sel === true && p.ins === true && p.upd === false && p.del === false && p.tru === false)) {
        tableMismatches.push({ table, ...p });
      }
    }
    if (tableMismatches.length) throw new Error(`audit table privilege mismatches: ${JSON.stringify(tableMismatches)}`);

    const outbox = (await mfgClient.query(
      `SELECT has_table_privilege($1, 'public.outbox_events', 'SELECT') AS sel,
              has_table_privilege($1, 'public.outbox_events', 'INSERT') AS ins,
              has_table_privilege($1, 'public.outbox_events', 'UPDATE') AS upd,
              has_table_privilege($1, 'public.outbox_events', 'DELETE') AS del`,
      [APP_ROLE],
    )).rows[0];
    if (!(outbox.sel && outbox.ins && outbox.upd && outbox.del)) throw new Error(`outbox_events privileges unexpected ${JSON.stringify(outbox)}`);

    const versionCols = {};
    for (const col of ASSET_VERSION_CONTENT_COLUMNS) {
      versionCols[col] = (await mfgClient.query(
        "SELECT has_column_privilege($1, 'public.asset_version', $2, 'UPDATE') AS upd", [APP_ROLE, col],
      )).rows[0].upd;
    }
    for (const col of ASSET_VERSION_PROJECTION_COLUMNS) {
      versionCols[col] = (await mfgClient.query(
        "SELECT has_column_privilege($1, 'public.asset_version', $2, 'UPDATE') AS upd", [APP_ROLE, col],
      )).rows[0].upd;
    }
    const badVersionCols = [
      ...ASSET_VERSION_CONTENT_COLUMNS.filter((col) => versionCols[col] !== false),
      ...ASSET_VERSION_PROJECTION_COLUMNS.filter((col) => versionCols[col] !== true),
    ];
    if (badVersionCols.length) throw new Error(`asset_version column privilege mismatches: ${badVersionCols.join(',')}`);

    const skillPriv = (await mfgClient.query(
      `SELECT has_table_privilege($1, 'public.skill', 'SELECT') AS sel,
              has_table_privilege($1, 'public.skill', 'INSERT') AS ins,
              has_table_privilege($1, 'public.skill', 'UPDATE') AS upd,
              has_table_privilege($1, 'public.skill', 'DELETE') AS del`,
      [APP_ROLE],
    )).rows[0];
    if (!(skillPriv.sel && skillPriv.ins && skillPriv.upd === false && skillPriv.del)) {
      throw new Error(`skill table privileges unexpected ${JSON.stringify(skillPriv)}`);
    }
    const skillCols = {};
    for (const col of [...SKILL_UPDATE_COLUMNS, 'content_digest']) {
      skillCols[col] = (await mfgClient.query(
        "SELECT has_column_privilege($1, 'public.skill', $2, 'UPDATE') AS upd", [APP_ROLE, col],
      )).rows[0].upd;
    }
    if (skillCols.content_digest !== false || SKILL_UPDATE_COLUMNS.some((col) => skillCols[col] !== true)) {
      throw new Error(`skill column privilege mismatches: ${JSON.stringify(skillCols)}`);
    }
    return {
      auditTables: REVOKED_TABLES.length,
      auditTablesPrivileges: 'SELECT/INSERT=true; UPDATE/DELETE/TRUNCATE=false',
      outboxEvents: outbox,
      assetVersionContentColumnsRevoked: ASSET_VERSION_CONTENT_COLUMNS.length,
      assetVersionProjectionColumnsGranted: ASSET_VERSION_PROJECTION_COLUMNS.length,
      skillContentDigestUpdate: skillCols.content_digest,
      skillOtherColumnsUpdate: true,
    };
  });

  await runCheck('mfg-owner-bypass', '所有者绕过（mfg）：仅作为边界证据，不计为 eaagp_app 通过', async () => {
    const row = (await mfgClient.query(
      `SELECT has_table_privilege($1, 'public.asset_version', 'UPDATE') AS av_upd,
              has_table_privilege($1, 'public.asset_audit_event', 'UPDATE') AS aae_upd,
              has_table_privilege($1, 'public.skill', 'UPDATE') AS skill_upd,
              has_column_privilege($1, 'public.skill', 'content_digest', 'UPDATE') AS skill_digest_upd`,
      [PG_USER],
    )).rows[0];
    if (!(row.av_upd && row.aae_upd && row.skill_upd && row.skill_digest_upd)) {
      throw new Error(`expected owner bypass for mfg: ${JSON.stringify(row)}`);
    }
    return {
      owner: PG_USER,
      assetVersionUpdate: row.av_upd,
      assetAuditEventUpdate: row.aae_upd,
      skillUpdate: row.skill_upd,
      skillContentDigestUpdate: row.skill_digest_upd,
      note: 'owner/superuser bypasses GRANT/REVOKE; not used as eaagp_app pass condition',
    };
  });

  // 仅为隔离演练打开 eaagp_app LOGIN + 随机临时口令（内存中，不打印/不落盘/不入证据）
  const appPassword = randomBytes(32).toString('base64url');
  state.appPasswordGenerated = true;
  await runCheck('lab-login-enabled', '隔离演练专用：为 eaagp_app 临时打开 LOGIN 并设置随机口令（仅内存，不入仓库/输出/证据）', async () => {
    await mfgClient.query(`ALTER ROLE ${APP_ROLE} LOGIN PASSWORD '${appPassword}'`);
    const row = (await mfgClient.query(
      `SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls
         FROM pg_authid WHERE rolname = $1`,
      [APP_ROLE],
    )).rows[0];
    if (row.rolcanlogin !== true || row.rolsuper !== false || row.rolcreatedb !== false || row.rolcreaterole !== false || row.rolbypassrls !== false) {
      throw new Error(`unexpected eaagp_app login attributes ${JSON.stringify(row)}`);
    }
    return {
      role: APP_ROLE,
      rolcanlogin: row.rolcanlogin,
      rolcreatedb: row.rolcreatedb,
      rolcreaterole: row.rolcreaterole,
      rolbypassrls: row.rolbypassrls,
      ephemeralPasswordInMemoryOnly: true,
      persistedToRepoOrEvidence: false,
      note: 'production role remains NOLOGIN/no password per migrations; this LOGIN exists only in the isolated drill instance',
    };
  });

  state.appPool = new Pool({
    host: dbConfig.host,
    port: dbConfig.port,
    user: APP_ROLE,
    password: appPassword,
    database: DB,
    max: 4,
    connectionTimeoutMillis: 15000,
  });
  const poolErrors = [];
  state.appPool.on('error', (error) => poolErrors.push(sanitizeText(error?.message ?? error)));
  const appPool = state.appPool;

  await runCheck('runtime-pool-login', '真实 pg.Pool 以 eaagp_app 登录：session_user=eaagp_app，非超级用户/非所有者', async () => {
    const row = (await appPool.query(
      `SELECT current_user AS app_user, session_user AS login_user, current_database() AS database,
              r.rolsuper, r.rolcanlogin, r.rolcreatedb, r.rolcreaterole, r.rolbypassrls
         FROM pg_roles r WHERE r.rolname = current_user`,
    )).rows[0];
    if (row.app_user !== APP_ROLE || row.login_user !== APP_ROLE || row.database !== DB) {
      throw new Error(`unexpected runtime identity ${JSON.stringify(row)}`);
    }
    if (row.rolsuper !== false || row.rolcreatedb !== false || row.rolcreaterole !== false || row.rolbypassrls !== false || row.rolcanlogin !== true) {
      throw new Error(`unexpected runtime role attributes ${JSON.stringify(row)}`);
    }
    // 多次查询验证连接池可复用
    const one = (await appPool.query('SELECT 1 AS ok')).rows[0].ok;
    const two = (await appPool.query('SELECT current_user AS u')).rows[0].u;
    if (one !== 1 || two !== APP_ROLE) throw new Error('runtime pool reuse check failed');
    return {
      currentUser: row.app_user,
      sessionUser: row.login_user,
      database: row.database,
      superuser: row.rolsuper,
      canLogin: row.rolcanlogin,
      canCreateDb: row.rolcreatedb,
      canCreateRole: row.rolcreaterole,
      bypassRls: row.rolbypassrls,
      poolReuse: 'PASS',
      note: 'real login connection (not SET ROLE); session_user equals current_user',
    };
  });

  await runCheck('runtime-ddl-and-role-escalation-denied', 'eaagp_app 不能 DDL/建角色/切换为 mfg（均 42501）', async () => {
    const probes = [
      ['CREATE TABLE', 'CREATE TABLE public.item94_denied_table (id int)', true],
      ['CREATE ROLE', 'CREATE ROLE item94_denied_role', false],
      ['ALTER TABLE', 'ALTER TABLE asset_definition ADD COLUMN item94_probe text', true],
      ['DROP TABLE', 'DROP TABLE asset_definition', true],
      ['SET ROLE mfg', 'SET ROLE mfg', true],
    ];
    const observed = {};
    for (const [label, sql, wrap] of probes) {
      await expectSqlState(appPool, sql, [], '42501', wrap);
      observed[label] = '42501';
    }
    return { probes: observed, deniedCount: probes.length };
  });

  await runCheck('runtime-legit-writes-no-false-42501', 'eaagp_app 运行池正常写路径（asset/skill/audit/outbox/audit-events）无 42501 误伤', async () => {
    const hash = (ch) => `sha256:${ch.repeat(64)}`;
    await appPool.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status) VALUES
         ('asset.item94', 'tool', 'item94 tool', 'u.owner', $1, 'active'),
         ('asset.item94.import', 'tool', 'item94 import', 'u.owner', $1, 'active'),
         ('asset.item94.ont', 'ontology', 'item94 ontology', 'u.owner', $1, 'active')`,
      [TENANT],
    );
    await appPool.query(
      `INSERT INTO asset_version
         (id, asset_id, version, content_digest, schema, deps, acl, source, asset_type_code, type_schema_version)
       VALUES
         ('asset.item94@1.0.0', 'asset.item94', '1.0.0', $1, '{"k":1}'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, 'tool', 'eaagp.tool/v1'),
         ('asset.item94.import@1.0.0', 'asset.item94.import', '1.0.0', $2, '{}'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, 'tool', 'eaagp.tool/v1')`,
      [hash('1'), hash('2')],
    );
    const projectionUpdate = await appPool.query(
      `UPDATE asset_version
          SET status='ACTIVE', lifecycle_state='DRAFT', lifecycle_state_at=now(),
              eval_status='pending', lifecycle_revision=1
        WHERE id='asset.item94@1.0.0'`,
    );
    if (projectionUpdate.rowCount !== 1) throw new Error('projection update did not update row');

    await appPool.query(
      `INSERT INTO skill (id, name, description, when_to_use, content, version, content_digest)
       VALUES ('skill.item94', 'item94-skill', 'item94 initial', 'item94 when', '# item94', '1.0.0', $1)`,
      [hash('9')],
    );
    const skillUpdate = await appPool.query(
      `UPDATE skill SET description='item94 updated', content='# item94 v2', version='1.0.1', updated_at=now()
        WHERE id='skill.item94' RETURNING content_digest`,
    );
    if (skillUpdate.rowCount !== 1) throw new Error('skill allowed-column update did not update row');

    // 真实服务函数：资产审计链（asset_audit_event INSERT）
    const auditFirst = await appendAssetAuditEvent(appPool, {
      tenantId: TENANT,
      chainId: `${TENANT}:item94:a`,
      action: 'ast.version.freeze',
      resourceType: 'asset_version',
      resourceId: 'asset.item94@1.0.0',
      outcome: 'SUCCEEDED',
      safeReasonCode: 'ITEM94_APPEND_1',
      requestId: 'req-item94-audit-1',
    });
    const auditSecond = await appendAssetAuditEvent(appPool, {
      tenantId: TENANT,
      chainId: `${TENANT}:item94:a`,
      action: 'ast.version.freeze',
      resourceType: 'asset_version',
      resourceId: 'asset.item94@1.0.0',
      outcome: 'SUCCEEDED',
      safeReasonCode: 'ITEM94_APPEND_2',
      requestId: 'req-item94-audit-2',
    });
    if (auditFirst.sequence !== 1 || auditSecond.sequence !== 2 || auditSecond.prevEventHash !== auditFirst.eventHash) {
      throw new Error('asset_audit_event chain mismatch');
    }

    // 真实服务函数：生命周期投影 + 事件 + 审计 + outbox 同事务（asset_lifecycle_event / asset_version projection / asset_audit_event / outbox_events）
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      const input = {
        assetId: 'asset.item94',
        versionId: 'asset.item94@1.0.0',
        toState: 'FROZEN',
        fromState: null,
        actorType: 'service',
        actorId: 'item94',
        requestId: 'req-item94-lifecycle',
        tenantId: TENANT,
        reason: 'item94 isolated drill',
        idempotencyKey: 'item94:lifecycle:freeze',
        contentDigest: hash('1'),
      };
      const first = await recordLifecycleEvent(client, input);
      const replay = await recordLifecycleEvent(client, input);
      if (first.replayed !== false || replay.replayed !== true || replay.event.event_id !== first.event.event_id) {
        throw new Error('lifecycle event idempotency mismatch');
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    // 真实服务函数：outbox relay 以 eaagp_app 更新 outbox_events status/sent_at
    const subjects = [];
    const sent = await relayOutboxOnce(appPool, async (subject) => { subjects.push(subject); });
    if (sent < 1 || !subjects.includes('asset.version.frozen.v1')) {
      throw new Error(`relayOutboxOnce sent=${sent} subjects=${subjects.join(',')}`);
    }
    const outboxRow = (await appPool.query(
      `SELECT status, sent_at FROM outbox_events
        WHERE aggregate_type='asset_version' AND aggregate_id='asset.item94@1.0.0'
          AND event_type='asset.version.frozen.v1' ORDER BY id LIMIT 1`,
    )).rows[0];
    if (!outboxRow || outboxRow.status !== 'sent' || !outboxRow.sent_at) throw new Error('outbox relay update not persisted');

    // 其他运行期写入：审计/决策/记录/证据表（均为真实 eaagp_app 登录连接）
    await appPool.query(
      `INSERT INTO runtime_audit_event (event_id, tenant_id, runtime_identity, action, resource, outcome)
       VALUES ('rt.item94', $1, 'rit.item94', 'knowledge.retrieve', 'asset.item94@1.0.0', 'PERMIT')`,
      [TENANT],
    );
    await appPool.query(
      `INSERT INTO authorization_decisions (id, subject, resource, action, decision, tenant_id)
       VALUES ('dec.item94', 'u.owner', 'asset.item94', 'ast.version.read', 'PERMIT', $1)`,
      [TENANT],
    );
    await appPool.query(
      `INSERT INTO authz_log (user_id, resource, action, data_scope, allowed)
       VALUES ('u.owner', 'asset.item94', 'ast.version.read', '{}', true)`,
    );
    await appPool.query(`INSERT INTO run_ledger (who, post) VALUES ('u.owner', 'item94')`);
    await appPool.query(
      `INSERT INTO normalized_run_event (event_id, event_type, tenant_id) VALUES ('nre.item94', 'run.completed', $1)`,
      [TENANT],
    );
    await appPool.query(
      `INSERT INTO artifact_release_pointer
         (id, idempotency_key, version_ids, version_set_digest, content_digest, size_bytes, object_uri, payload_digest)
       VALUES ('rel.item94', 'item94-release-key', '["asset.item94@1.0.0"]'::jsonb, $1, $2, 3, 'file:///item94.bin', $3)`,
      [hash('1'), hash('2'), hash('3')],
    );

    const lifecycle = (await appPool.query(
      `SELECT e.to_state, av.lifecycle_state, av.content_digest
         FROM asset_lifecycle_event e JOIN asset_version av ON av.id = e.asset_version_id
        WHERE e.idempotency_key = 'item94:lifecycle:freeze'`,
    )).rows[0];
    if (!lifecycle || lifecycle.to_state !== 'FROZEN' || lifecycle.lifecycle_state !== 'FROZEN') {
      throw new Error(`lifecycle projection mismatch ${JSON.stringify(lifecycle)}`);
    }
    return {
      assetVersionInsert: 2,
      assetVersionProjectionUpdate: 1,
      skillInsert: 1,
      skillAllowedColumnUpdate: 1,
      assetAuditEventChain: 'sequence 1 -> 2 (prevEventHash linked)',
      lifecycleEventIdempotentReplay: true,
      lifecycleProjection: 'FROZEN',
      outboxEventsRelayUpdate: `status=sent (sent=${sent}, subject=asset.version.frozen.v1)`,
      runtimeEvidenceInserts: ['runtime_audit_event', 'authorization_decisions', 'authz_log', 'run_ledger', 'normalized_run_event', 'artifact_release_pointer'],
    };
  });

  await runCheck('item80-hard-edge-for-update', 'item 80③：eaagp_app hard 边 FOR UPDATE 与允许写路径无 42501，内容列 UPDATE/DELETE 仍拒绝', async () => {
    const sourceId = 'asset.item94@1.0.0';
    const targetId = 'asset.item94.import@1.0.0';
    const edgeId = 'dep.item94.hard.1';
    const before = {
      rls: (await appPool.query(ITEM80_RLS_SQL)).rows,
      tables: (await appPool.query(ITEM80_TABLE_PRIV_SQL)).rows,
      columns: (await appPool.query(ITEM80_COLUMN_PRIV_SQL, [[...ASSET_VERSION_CONTENT_COLUMNS, ...ASSET_VERSION_PROJECTION_COLUMNS]])).rows,
    };
    const contentBefore = (await mfgClient.query(
      'SELECT content_digest, schema FROM asset_version WHERE id=$1',
      [sourceId],
    )).rows[0];
    for (const column of ASSET_VERSION_CONTENT_COLUMNS) {
      const row = before.columns.find((item) => item.attname === column);
      if (!row || row.can_update !== false) throw new Error(`content column ${column} UPDATE is not revoked`);
    }
    for (const column of ASSET_VERSION_PROJECTION_COLUMNS) {
      const row = before.columns.find((item) => item.attname === column);
      if (!row || row.can_update !== true) throw new Error(`projection column ${column} UPDATE is missing`);
    }
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      const who = (await client.query('SELECT session_user AS session_user, current_user AS current_user')).rows[0];
      if (who.session_user !== APP_ROLE || who.current_user !== APP_ROLE) {
        throw new Error(`hard-edge session is ${who.session_user}/${who.current_user}`);
      }
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1::text))', [ITEM80_LOCK_KEY]);
      for (const id of [sourceId, targetId].sort()) {
        const locked = await client.query(ITEM80_FOR_UPDATE_SQL, [id]);
        if (locked.rowCount !== 1) throw new Error(`FOR UPDATE locked ${locked.rowCount} rows for ${id}`);
      }
      const projection = await client.query(ITEM80_PROJECTION_UPDATE_SQL, [sourceId]);
      if (projection.rowCount !== 1) throw new Error('allowed projection update did not match one row');
      const inserted = await client.query(ITEM80_INSERT_SQL, [
        edgeId, TENANT, sourceId, targetId, `sha256:${'a'.repeat(64)}`, 'item94',
      ]);
      if (inserted.rowCount !== 1) throw new Error('hard edge insert did not insert one row');
      const read = await client.query(ITEM80_READ_SQL, [edgeId]);
      if (read.rowCount !== 1 || read.rows[0].relation_type !== 'hard') throw new Error('hard edge readback mismatch');
      const audit = await appendAssetAuditEvent(client, {
        tenantId: TENANT,
        chainId: `${TENANT}:item80:hard`,
        action: 'ast.dependency.update',
        resourceType: 'asset_dependency',
        resourceId: edgeId,
        outcome: 'SUCCEEDED',
        safeReasonCode: 'ITEM80_HARD_EDGE',
        requestId: 'req-item80-hard-edge',
      });
      if (!audit?.eventId) throw new Error('hard-edge audit insert returned no event');
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    const denied = {};
    await expectSqlState(appPool, ITEM80_CONTENT_UPDATE_SQL, [sourceId, `sha256:${'b'.repeat(64)}`], '42501');
    denied.contentDigestUpdate = '42501';
    await expectSqlState(appPool, ITEM80_SCHEMA_UPDATE_SQL, [sourceId], '42501');
    denied.schemaUpdate = '42501';
    await expectSqlState(appPool, ITEM80_DELETE_SQL, [sourceId], '42501');
    denied.delete = '42501';
    const contentAfter = (await mfgClient.query(
      'SELECT content_digest, schema FROM asset_version WHERE id=$1',
      [sourceId],
    )).rows[0];
    if (JSON.stringify(contentBefore) !== JSON.stringify(contentAfter)) throw new Error('asset_version content changed');
    const after = {
      rls: (await appPool.query(ITEM80_RLS_SQL)).rows,
      tables: (await appPool.query(ITEM80_TABLE_PRIV_SQL)).rows,
      columns: (await appPool.query(ITEM80_COLUMN_PRIV_SQL, [[...ASSET_VERSION_CONTENT_COLUMNS, ...ASSET_VERSION_PROJECTION_COLUMNS]])).rows,
    };
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('role privileges or RLS changed during the probe');
    return {
      sessionUser: APP_ROLE,
      forUpdateSql: ITEM80_FOR_UPDATE_SQL,
      forUpdate: 'ok',
      projectionUpdate: 'ok',
      hardEdgeInsert: edgeId,
      auditInsert: 'ok',
      denied,
      contentUnchanged: true,
      privilegesUnchanged: true,
      rls: before.rls,
      mfgBypassCountedAsPass: false,
      grantsAdded: false,
      rowSecurityAltered: false,
    };
  });

  await runCheck('expected-42501-still-enforced', '预期收紧仍返回 42501（非误伤）：内容列/身份列/DELETE/skill.content_digest/混合更新', async () => {
    const hash = (ch) => `sha256:${ch.repeat(64)}`;
    const before = (await mfgClient.query(
      `SELECT content_digest, lifecycle_state, schema FROM asset_version WHERE id='asset.item94@1.0.0'`,
    )).rows[0];
    const probes = [
      ['asset_version.content_digest UPDATE', `UPDATE asset_version SET content_digest=$1 WHERE id='asset.item94@1.0.0'`],
      ['asset_version.schema UPDATE', `UPDATE asset_version SET schema='{"k":2}'::jsonb WHERE id='asset.item94@1.0.0'`],
      ['asset_version.created_by UPDATE', `UPDATE asset_version SET created_by='x' WHERE id='asset.item94@1.0.0'`],
      ['asset_version DELETE', `DELETE FROM asset_version WHERE id='asset.item94@1.0.0'`],
      ['asset_version mixed content+projection UPDATE', `UPDATE asset_version SET lifecycle_state='PUBLISHED', content_digest=$1 WHERE id='asset.item94@1.0.0'`],
      ['skill.content_digest UPDATE', `UPDATE skill SET content_digest=$1 WHERE id='skill.item94'`],
    ];
    const denied = {};
    for (const [label, sql] of probes) {
      const params = sql.includes('$1') ? [hash('f')] : [];
      await expectSqlState(appPool, sql, params, '42501');
      denied[label] = '42501';
    }
    const after = (await mfgClient.query(
      `SELECT content_digest, lifecycle_state, schema FROM asset_version WHERE id='asset.item94@1.0.0'`,
    )).rows[0];
    const skillAfter = (await mfgClient.query(
      `SELECT content_digest, description, version FROM skill WHERE id='skill.item94'`,
    )).rows[0];
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('asset_version mutated despite 42501');
    if (skillAfter.content_digest !== hash('9') || skillAfter.description !== 'item94 updated' || skillAfter.version !== '1.0.1') {
      throw new Error('skill mutated unexpectedly');
    }
    return { deniedProbes: denied, deniedCount: Object.keys(denied).length, contentAndProjectionUnchanged: true };
  });

  await runCheck('audit-tables-denial-under-real-login', '真实 eaagp_app 登录下 26 张审计/追加表 UPDATE/DELETE/TRUNCATE 共 78 次均为 42501，且不改变行数', async () => {
    const beforeCounts = {};
    for (const table of REVOKED_TABLES) {
      beforeCounts[table] = (await mfgClient.query(`SELECT count(*)::int AS n FROM public."${table}"`)).rows[0].n;
      const columnRow = (await mfgClient.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema='public' AND table_name=$1 AND is_generated='NEVER'
          ORDER BY ordinal_position LIMIT 1`,
        [table],
      )).rows[0];
      if (!columnRow) throw new Error(`no usable column for ${table}`);
      const column = columnRow.column_name;
      await expectSqlState(appPool, `UPDATE public."${table}" SET "${column}" = "${column}" WHERE false`, [], '42501');
      await expectSqlState(appPool, `DELETE FROM public."${table}" WHERE false`, [], '42501');
      await expectSqlState(appPool, `TRUNCATE TABLE public."${table}"`, [], '42501');
    }
    for (const table of REVOKED_TABLES) {
      const after = (await mfgClient.query(`SELECT count(*)::int AS n FROM public."${table}"`)).rows[0].n;
      if (after !== beforeCounts[table]) throw new Error(`row count changed for ${table}: ${beforeCounts[table]} -> ${after}`);
    }
    return {
      tables: REVOKED_TABLES.length,
      denialProbes: REVOKED_TABLES.length * 3,
      sqlstate: '42501',
      rowsUnchanged: true,
      sessionUser: 'eaagp_app',
    };
  });

  await runCheck('runtime-pool-after-checks', '全部检查后运行池仍可用，无异常/掉线/未预期 42501', async () => {
    const row = (await appPool.query(
      `SELECT current_user AS u, (SELECT count(*)::int FROM asset_version) AS versions,
              (SELECT count(*)::int FROM asset_audit_event) AS audit_rows`,
    )).rows[0];
    if (row.u !== APP_ROLE || row.versions < 1 || row.audit_rows < 1) throw new Error(`unexpected final pool state ${JSON.stringify(row)}`);
    if (poolErrors.length) throw new Error(`pool errors observed: ${poolErrors.join(' | ')}`);
    return {
      currentUser: row.u,
      assetVersions: row.versions,
      assetAuditRows: row.audit_rows,
      poolTotalCount: appPool.totalCount,
      poolIdleCount: appPool.idleCount,
      poolErrors,
    };
  });

  const summary = baseSummary({
    env: {
      node: process.version,
      platform: `${process.platform}/${process.arch}`,
      commitSha,
      clearedEnvKeys: envInfo.clearedEnvKeys,
    },
    drillScope: 'account separation + eaagp_app runtime pool 42501 false-positive check (isolated)',
  });
  summary.counts = counts();
  summary.results = results;
  writeEvidence(summary, renderReport(summary));
  const c = counts();
  console.log(`[item94-drill] done PASS=${c.pass} FAIL=${c.fail} NOT RUN=${c.notRun}`);
  return c.fail > 0 ? 1 : 0;
}

async function cleanup() {
  try { await state.appPool?.end(); } catch { /* ignore */ }
  try { await state.mfgClient?.end(); } catch { /* ignore */ }
  try { await state.epg?.stop(); } catch { /* ignore */ }
  if (state.dockerContainer) {
    runDocker(['rm', '-f', state.dockerContainer], 30000);
    state.dockerContainer = null;
  }
  if (state.tempPlan) {
    try {
      cleanupRunDirectory(state.tempPlan);
    } catch (error) {
      log(`temp cleanup refused: ${sanitizeText(error?.message ?? error)}`);
    }
  }
}

let exitCode = 1;
try {
  exitCode = await main();
} catch (error) {
  record('unexpected-error', '演练脚本未预期异常', 'FAIL', { error: sanitizeText(error?.message ?? String(error)), stack: sanitizeText(error?.stack ?? '') });
  try {
    const summary = baseSummary({ unexpectedError: sanitizeText(error?.message ?? String(error)) });
    summary.results = results;
    summary.counts = counts();
    writeEvidence(summary, renderReport(summary));
  } catch { /* best effort */ }
  exitCode = 1;
} finally {
  await cleanup();
}
process.exit(exitCode);
