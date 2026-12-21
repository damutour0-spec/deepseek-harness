// ACX-B-M2 一致性验证（M2-1 ~ M2-7）——lab 证据，只读产品行为，不改产品代码。
//
// 目标（对齐 .tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md §4.6）：
//   同一次发布提交里，投影、生命周期事件、业务审计、审批消费引用要么都在，要么都不在；
//   审计只追加、不被改写；审批消费引用不悬空；中断不产生半成品或第二次消费。
//
// 覆盖：
//   M2-1 正向一致：一次带 SEC 审批消费的发布，四类事实同一事务（用 PostgreSQL xmin 校验），
//        并以 approvalId / assetVersionId / contentDigest / requestId 交叉一致。
//   M2-2 全缺席：发布门禁未放行（无 approvalId / 跨租户审批不可见）时，发布的四类业务事实
//        全部不存在，不得部分写入。事务外的 permit/DENY 审计不是这四类业务事实，显式计数并排除。
//   M2-3 回滚原子性：Outbox 注入失败时事务整笔回滚——投影/事件/业务审计/审批消费都不留。
//   M2-4 审计不可改写：应用层无 UPDATE/DELETE asset_audit_event；写入前后既有审计行的
//        event_hash / sequence / prev_event_hash 不变，链式哈希与序号只追加。
//   M2-5 引用完整：approval 消费引用、生命周期事件 approval_id、outbox 引用都能解析，不悬空。
//        发布路径不写 asset_version.approval_id；该列只在 APPROVED 路径写入，另有正向子例。
//   M2-6 提交前/后中断：复用 GAPA-R3-01.INTERRUPT 的 outbox 触发器 kill 后端与断连注入；
//        提交前四类全无，提交后四类全有，不得部分写入。
//   M2-7 中断不导致审计改写/重复消费：同键重试/重放只保留一份，event_hash/sequence 与
//        审批消费引用前后一致。
//
// 本次只覆盖“提交前/提交后（连接/后端）”两种中断；治理进程 SIGKILL、投递中、并发同键仍未覆盖，
// 见证据 JSON 的 notRun。
// 环境：优先使用一次性 Docker `postgres:16.16` 容器（检测 `docker info` 可用时自动启用），
// 不可用时回退 embedded-postgres 并如实打印实际 server_version；也可用环境变量强制指定：
//   ACX_B_M2_DATABASE_URL / ACX_B_M2_PG_URL  外部一次性 PostgreSQL URL（优先级最高）
//   ACX_B_M2_PG_MODE=auto|docker|embedded     默认 auto：有 Docker 用 postgres:16.16，否则 embedded
//   ACX_B_M2_PG_IMAGE=postgres:16.16          Docker 镜像 tag（可传 tag@sha256:... 固定 digest）
// 测试断言在三种路径下完全相同，不放宽；不是生产验收。
// 证据是一次性 lab 隔离库结果，不代表生产准入。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test, { after, before, describe } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { consumeApprovalForAssetRelease, createApproval, registerSecApprovals } from '../src/sec-approvals.ts';
import { recordLifecycleEvent } from '../src/asset-lifecycle.ts';
import {
  grantPayload, grantRef, nonceFor, runMigrations, user,
} from './sec-approvals-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_b_m2';
const USER = 'mfg';
const PASS = 'mfg';
// Windows 非 ASCII 用户目录下 initdb 会把路径字节写进 UTF8 bootstrap；允许用 ASCII 数据目录
// （例如 subst 盘符）覆盖。默认放 test 目录，正常 ASCII/CI 环境无需覆盖。
const PG_DIR = process.env.ACX_B_M2_PGDATA || join(HERE, `../.pgdata-test-acx-b-m2-${process.pid}`);
const EVIDENCE_PATH = process.env.ACX_B_M2_EVIDENCE_PATH || '';
const PG_MODE = (process.env.ACX_B_M2_PG_MODE || 'auto').toLowerCase();
const PG_IMAGE = process.env.ACX_B_M2_PG_IMAGE || 'postgres:16.16';
const EXTERNAL_PG_URL = process.env.ACX_B_M2_DATABASE_URL || process.env.ACX_B_M2_PG_URL || '';
const DOCKER_CONTAINER = `acx-b-m2-pg16-${process.pid}-${randomUUID().slice(0, 8)}`;
const previousAuthDisabled = process.env.AUTH_DISABLED;

const DIGEST = (seed) => `sha256:${createHash('sha256').update(`acx-b-m2:${seed}`).digest('hex')}`;
const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const approverA = user('u.approver.a', 'mkt-grant-approver');
const approverB = user('u.approver.b', 'mkt-grant-approver');

let epg;
let dockerStarted = false;
let pool;
let app;
let admin;
let dbConfig;
let m21;
let m26;
const evidence = {
  kind: 'acx-b-m2-consistency-lab',
  pgVersion: null,
  pgServerVersion: null,
  pgMode: null,
  pgImage: null,
  pg16: null,
  cases: {},
  notRun: [
    '治理进程本身 SIGKILL / OS 崩溃（本单只做隔离库连接/后端注入）',
    '投递进行中被打断（测试未启动 Outbox relay/投递进程）',
    '并发或多进程同时用同一幂等键发布（--test-concurrency=1，未做多后端竞态）',
  ],
  note: 'LAB evidence from a disposable embedded PostgreSQL; NOT production admission.',
};

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function docker(args, { allowFailure = false, timeout = 180_000 } = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout });
  const stdout = (result.stdout || '').trim();
  const stderr = (result.stderr || '').trim();
  const ok = !result.error && result.status === 0;
  if (!ok && !allowFailure) {
    const detail = result.error?.message || stderr || stdout || `exit ${result.status}`;
    throw new Error(`docker ${args.join(' ')} failed: ${detail}`);
  }
  return { ok, stdout, stderr, status: result.status, error: result.error };
}

/** 仅探测 `docker info` 是否可用；不可用时返回原因，供回退 embedded 时如实打印。 */
function probeDocker() {
  const probe = docker(['info', '--format', '{{.ServerVersion}}'], { allowFailure: true, timeout: 15_000 });
  if (!probe.ok) {
    return {
      available: false,
      reason: probe.error?.message || probe.stderr || probe.stdout || `docker info exit ${probe.status}`,
    };
  }
  return { available: true, serverVersion: probe.stdout };
}

function cleanupDocker() {
  if (!dockerStarted) return;
  dockerStarted = false;
  spawnSync('docker', ['rm', '-f', DOCKER_CONTAINER], { encoding: 'utf8', timeout: 30_000 });
}

function parseExternalUrl(value) {
  const parsed = new URL(value);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) throw new Error('external PostgreSQL URL must include a database name');
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 5432,
    user: decodeURIComponent(parsed.username) || USER,
    password: decodeURIComponent(parsed.password) || PASS,
    database,
  };
}

async function waitForPostgres(config, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    const client = new Client(config);
    try {
      await client.connect();
      await client.query('SELECT 1');
      await client.end();
      return;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw lastError ?? new Error('postgres did not become ready');
}

async function startDockerPostgres() {
  docker(['rm', '-f', DOCKER_CONTAINER], { allowFailure: true, timeout: 30_000 });
  try {
    docker([
      'run', '-d', '--name', DOCKER_CONTAINER,
      '-e', `POSTGRES_USER=${USER}`,
      '-e', `POSTGRES_PASSWORD=${PASS}`,
      '-e', `POSTGRES_DB=${DB}`,
      '-p', '127.0.0.1::5432',
      PG_IMAGE,
    ], { timeout: 300_000 });
    dockerStarted = true;
    const mapped = docker(['port', DOCKER_CONTAINER, '5432/tcp']).stdout.split(/\r?\n/)[0] ?? '';
    const port = Number(mapped.split(':').pop());
    if (!Number.isInteger(port) || port <= 0) throw new Error(`docker did not publish 5432: ${mapped}`);
    const config = { host: '127.0.0.1', port, user: USER, password: PASS, database: DB };
    await waitForPostgres(config);
    return config;
  } catch (error) {
    cleanupDocker();
    throw error;
  }
}

async function startEmbeddedPostgres() {
  const port = await freePort();
  epg = new EmbeddedPostgres({
    databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
    // Windows 中文系统默认 locale（936/GBK）会让 initdb 在 bootstrap 阶段写入 GBK 字节。
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  return { host: '127.0.0.1', port, user: USER, password: PASS, database: DB };
}

async function startDb() {
  let mode = PG_MODE;
  let image = null;
  let fallbackReason = null;
  let config;
  if (!['auto', 'docker', 'embedded'].includes(mode)) {
    throw new Error(`ACX_B_M2_PG_MODE must be auto|docker|embedded, got ${mode}`);
  }
  if (EXTERNAL_PG_URL) {
    mode = 'external';
    config = parseExternalUrl(EXTERNAL_PG_URL);
  } else {
    if (mode === 'docker' || mode === 'auto') {
      const probe = probeDocker();
      if (probe.available) {
        try {
          config = await startDockerPostgres();
          mode = 'docker';
          image = PG_IMAGE;
        } catch (error) {
          if (PG_MODE === 'docker') throw error;
          fallbackReason = `Docker ${PG_IMAGE} start failed: ${error?.message ?? error}`;
        }
      } else if (PG_MODE === 'docker') {
        throw new Error(`ACX_B_M2_PG_MODE=docker but Docker is unavailable: ${probe.reason}`);
      } else {
        fallbackReason = `Docker unavailable: ${probe.reason}`;
      }
    }
    if (!config) {
      mode = 'embedded';
      config = await startEmbeddedPostgres();
    }
  }
  try {
    const client = new Client(config);
    await client.connect();
    await runMigrations(client);
    const meta = (await client.query(
      "SELECT version() AS version, current_setting('server_version') AS server_version",
    )).rows[0];
    await client.end();
    pool = new Pool({ ...config, max: 8 });
    // 中断注入会终止池中后端；吞掉连接级错误，避免未处理事件影响断言。
    pool.on('error', () => {});
    pool.on('connect', (c) => c.on('error', () => {}));
    return {
      version: meta.version,
      serverVersion: meta.server_version,
      mode,
      image,
      fallbackReason,
      config,
    };
  } catch (error) {
    cleanupDocker();
    await epg?.stop().catch(() => {});
    throw error;
  }
}

function inject(method, path, { body, headers = {}, requestId } = {}) {
  const h = { 'x-test-auth': JSON.stringify(ownerA), ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (requestId) h['x-request-id'] = requestId;
  return app.inject({
    method,
    url: path,
    headers: h,
    payload: body === undefined ? undefined : body,
  });
}

const encode = (value) => encodeURIComponent(value);

async function approve(approvalId, payloadHash, headers) {
  const nonce = await nonceFor(app, approvalId, headers);
  assert.equal(nonce.statusCode, 200, nonce.body);
  return app.inject({
    method: 'POST', url: `/api/v1/approvals/${approvalId}/decide`, headers,
    payload: { decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: nonce.json().nonce },
  });
}

/** 建一条真实的二票 SEC 审批，绑定 action/resource/assetVersionId/contentDigest。 */
async function makeApproved(binding, {
  tenantId = 'tenant-a', requester = 'u.requester', approvers = [approverA, approverB],
} = {}) {
  const payload = grantPayload({ ...binding, tenantId });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const created = await createApproval(client, {
      principalId: requester, tenantIds: [tenantId], requestId: `acx-b-m2-create-${tenantId}`, auditPool: pool,
    }, {
      kind: 'market-agent-grant', tenantId, subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload,
    });
    await client.query('COMMIT');
    for (const headers of approvers) {
      const res = await approve(created.approvalId, created.payloadHash, headers);
      assert.equal(res.statusCode, 200, res.body);
    }
    return created;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 插入一个“类型要求审批”的资产版本。lifecycle_state 直接给 EVALUATED，
 * 并补同 digest 的 passed 评估，使既有 publish 路由的评估门禁通过。
 */
async function insertEvaluatedAsset(suffix, { lifecycle = 'EVALUATED', tenant = 'tenant-a' } = {}) {
  const assetId = `asset.acxbm2.${suffix}`;
  const versionId = `${assetId}@1.0.0`;
  const digest = DIGEST(suffix);
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Tool',$2,'u.owner-a',$3,'draft','tool','acxbm2')`,
    [assetId, assetId, tenant],
  );
  await pool.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, lifecycle_state, asset_type_code, status)
     VALUES ($1,$2,'1.0.0',$3,'{"name":"acx-b-m2"}','[]','{}','passed','u.owner-a',$4,'acxbm2','ACTIVE')`,
    [versionId, assetId, digest, lifecycle],
  );
  await pool.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, created_by, finished_at)
     VALUES ($1,$2,$3,$4,'ds.acx-b-m2','gate.acx-b-m2','passed','u.owner-a',now())`,
    [`aer.${createHash('sha256').update(`eval:${suffix}`).digest('hex').slice(0, 16)}`, tenant, versionId, digest],
  );
  return { assetId, versionId, digest };
}

const publish = (assetId, body, requestId, auth = ownerA) => inject(
  'POST',
  `/api/v1/assets/${encode(assetId)}/versions/1.0.0/publish`,
  { body, requestId, headers: { 'x-test-auth': JSON.stringify(auth) } },
);

const transition = (versionId, body, requestId, auth = ownerA) => inject(
  'POST',
  `/api/v1/asset-versions/${encode(versionId)}/lifecycle`,
  { body, requestId, headers: { 'x-test-auth': JSON.stringify(auth) } },
);

async function txidOf(sql, params) {
  const row = (await pool.query(sql, params)).rows[0];
  return row?.xmin == null ? null : String(row.xmin);
}

/** 读取一次发布事实的四类记录；用于一致性/回滚断言。 */
async function readPublishFacts({ versionId, requestId, approvalId }) {
  const version = (await pool.query(
    'SELECT id, lifecycle_state, content_digest, approval_id, xmin::text AS txid FROM asset_version WHERE id=$1',
    [versionId],
  )).rows[0] ?? null;
  const events = (await pool.query(
    "SELECT event_id, event_type, to_state, approval_id, content_digest, xmin::text AS txid FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED' ORDER BY occurred_at, event_id",
    [versionId],
  )).rows;
  const audits = (await pool.query(
    `SELECT event_id, action, outcome, safe_reason_code, request_id, resource_id, event_hash, sequence, xmin::text AS txid
       FROM asset_audit_event
      WHERE resource_id=$1 AND action='ast.version.publish' AND outcome='SUCCEEDED' AND safe_reason_code='ASSET_VERSION_PUBLISHED'
        AND ($2::text IS NULL OR request_id=$2)
      ORDER BY occurred_at, event_id`,
    [versionId, requestId ?? null],
  )).rows;
  const approval = approvalId
    ? (await pool.query(
      `SELECT id, status, consumed_at, consumed_asset_version_id, consumed_digest, consumed_action, consumed_resource, xmin::text AS txid
         FROM approvals WHERE id=$1`,
      [approvalId],
    )).rows[0] ?? null
    : null;
  const assetOutbox = (await pool.query(
    "SELECT id FROM outbox_events WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.published.v1'",
    [versionId],
  )).rows;
  const approvalOutbox = approvalId
    ? (await pool.query(
      "SELECT id FROM outbox_events WHERE aggregate_type='approval' AND aggregate_id=$1 AND event_type='approval.consumed.v1'",
      [approvalId],
    )).rows
    : [];
  // 拒绝/授权审计在业务事务之外，不是四类发布业务事实；显式采集，避免“全缺席”口径含糊。
  const denyAudits = (await pool.query(
    `SELECT event_id, action, outcome, safe_reason_code, request_id, resource_id, xmin::text AS txid
       FROM asset_audit_event
      WHERE resource_id=$1 AND outcome='DENY'
        AND ($2::text IS NULL OR request_id=$2)
      ORDER BY occurred_at, event_id`,
    [versionId, requestId ?? null],
  )).rows;
  const authzDenies = approvalId
    ? (await pool.query(
      `SELECT id, user_id, resource, action, allowed, data_scope, xmin::text AS txid
         FROM authz_log
        WHERE resource=$1 AND action='sec.approval.consume' AND allowed=false
        ORDER BY id DESC`,
      [`approval:${approvalId}`],
    )).rows
    : [];
  return { version, events, audits, approval, assetOutbox, approvalOutbox, denyAudits, authzDenies };
}

/**
 * M2-2/M2-3 的「四类发布业务事实」缺席断言：投影、生命周期事件、业务成功审计、审批消费引用。
 * 授权 permit 审计与事务外 DENY 审计不是这四类业务事实，由调用方显式计数并写明排除原因。
 */
function assertPublishBusinessFactsAbsent(facts) {
  assert.equal(facts.version?.lifecycle_state === 'PUBLISHED', false, 'projection must not become PUBLISHED');
  assert.equal(facts.events.length, 0, 'no ASSET_VERSION_PUBLISHED lifecycle event may survive');
  assert.equal(facts.audits.length, 0, 'no ASSET_VERSION_PUBLISHED business audit may survive');
  if (facts.approval) {
    assert.equal(facts.approval.status, 'APPROVED', 'approval must stay APPROVED');
    assert.equal(facts.approval.consumed_at, null, 'approval consumed_at must stay null');
    assert.equal(facts.approval.consumed_asset_version_id, null, 'approval consumed reference must stay null');
  }
  assert.equal(facts.assetOutbox.length, 0, 'no asset.version.published.v1 outbox row may survive');
  assert.equal(facts.approvalOutbox.length, 0, 'no approval.consumed.v1 outbox row may survive');
}

// ==================== M2-6/M2-7 中断注入（复用 GAPA-R3-01.INTERRUPT 的方式） ====================

async function setInterruptGate(mode) {
  await admin.query('UPDATE acx_b_m2_interrupt_gate SET mode=$1 WHERE id=1', [mode]);
}

/** 等发布事务在 outbox AFTER INSERT 触发器里进入 pg_sleep（COMMIT 之前）。 */
async function waitForSleepingPublish(timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const rows = (await admin.query(
      `SELECT pid, backend_xid::text AS txid
         FROM pg_stat_activity
        WHERE datname = current_database()
          AND pid <> pg_backend_pid()
          AND backend_xid IS NOT NULL
          AND wait_event = 'PgSleep'`,
    )).rows;
    if (rows[0]) return rows[0];
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error('timed out waiting for the publish transaction to sleep before commit');
}

/**
 * 提交后中断：在专用连接上按真实发布顺序写四类事实 → COMMIT → 销毁连接。
 * 提交已成功，四类事实应全部保留；这不是提交前回滚。
 */
async function commitPublishFactsThenDrop(version, approval, requestId) {
  const victim = new Client(dbConfig);
  victim.on('error', () => {});
  await victim.connect();
  let txid;
  try {
    await victim.query('BEGIN');
    txid = (await victim.query("SELECT pg_current_xact_id()::text AS txid, pg_backend_pid() AS pid")).rows[0];
    const consumed = await consumeApprovalForAssetRelease(victim, {
      principalId: 'u.owner-a', tenantIds: ['tenant-a'], requestId,
    }, {
      approvalId: approval.approvalId,
      tenantId: 'tenant-a',
      action: 'ast.version.publish',
      resource: version.versionId,
      assetVersionId: version.versionId,
      digest: version.digest,
    });
    assert.equal(consumed.status, 'CONSUMED');
    assert.equal(consumed.idempotentReplay, false);
    await recordLifecycleEvent(victim, {
      assetId: version.assetId,
      versionId: version.versionId,
      toState: 'PUBLISHED',
      fromState: 'EVALUATED',
      actorType: 'human',
      actorId: 'u.owner-a',
      requestId,
      tenantId: 'tenant-a',
      reason: 'acx-b-m2 M2-6 post-commit interrupt',
      approvalId: approval.approvalId,
      contentDigest: version.digest,
      idempotencyKey: `asset-lifecycle:publish:${version.versionId}:${version.digest}`,
      safeReasonCode: 'ASSET_VERSION_PUBLISHED',
    });
    await victim.query('COMMIT');
  } finally {
    // COMMIT 已返回；销毁连接模拟“提交后、响应/投递前”的客户端中断。
    const stream = victim.connection?.stream;
    if (stream) { stream.on('error', () => {}); stream.destroy(); }
    await victim.end().catch(() => {});
  }
  return txid;
}

function factTxids(facts) {
  return {
    asset_version: facts.version?.txid ?? null,
    lifecycle_event: facts.events[0]?.txid ?? null,
    business_audit: facts.audits[0]?.txid ?? null,
    approval: facts.approval?.txid ?? null,
  };
}

async function packageReleaseCount() {
  return Number((await admin.query('SELECT count(*)::int AS n FROM package_release')).rows[0].n);
}

async function snapshotAuditChain() {
  const rows = (await pool.query(
    `SELECT event_id, chain_id, sequence, tenant_id, prev_event_hash, event_hash, payload_hash
       FROM asset_audit_event ORDER BY chain_id, sequence`,
  )).rows;
  const byId = new Map(rows.map((row) => [row.event_id, row]));
  const perChain = new Map();
  for (const row of rows) {
    if (!perChain.has(row.chain_id)) perChain.set(row.chain_id, []);
    perChain.get(row.chain_id).push(row);
  }
  return { rows, byId, perChain };
}

function assertChainIntegrity(byChain) {
  for (const [chainId, rows] of byChain) {
    for (let i = 0; i < rows.length; i += 1) {
      assert.equal(rows[i].chain_id, chainId);
      if (i === 0) {
        assert.equal(rows[i].sequence, 1, `chain ${chainId} must start at sequence 1`);
        assert.equal(rows[i].prev_event_hash, 'sha256:' + '0'.repeat(64), `chain ${chainId} genesis prev hash mismatch`);
      } else {
        assert.equal(rows[i].sequence, rows[i - 1].sequence + 1, `chain ${chainId} sequence must be contiguous`);
        assert.equal(rows[i].prev_event_hash, rows[i - 1].event_hash, `chain ${chainId} prev_event_hash must link previous event_hash`);
      }
    }
  }
}

function writeEvidence() {
  const json = JSON.stringify(evidence, null, 2);
  if (EVIDENCE_PATH) writeFileSync(EVIDENCE_PATH, json + '\n', 'utf8');
  console.log('ACX_B_M2_EVIDENCE ' + json);
}

describe('acx-b-m2 consistency', { concurrency: 1 }, () => {
  before(async () => {
    process.env.AUTH_DISABLED = 'false';
    const meta = await startDb();
    const { version, serverVersion, mode, image, fallbackReason, config } = meta;
    evidence.pgVersion = version;
    evidence.pgServerVersion = serverVersion;
    evidence.pgMode = mode;
    evidence.pgImage = image;
    evidence.pg16 = String(serverVersion).startsWith('16.');
    if (fallbackReason) evidence.pgFallbackReason = fallbackReason;
    evidence.note = `LAB evidence from a disposable ${
      mode === 'docker' ? `Docker ${image}` : mode === 'external' ? 'external PostgreSQL' : 'embedded PostgreSQL'
    } (mode=${mode}, server_version=${serverVersion}); NOT production admission.`;
    console.log(`[acx-b-m2][env] mode=${mode} image=${image ?? 'embedded'} server_version=${serverVersion} version=${version}`);
    if (fallbackReason) console.log(`[acx-b-m2][env] fallback: ${fallbackReason}`);
    console.log(evidence.pg16
      ? `[acx-b-m2][env] PG16 RUN: server_version=${serverVersion} (mode=${mode}${image ? `, image=${image}` : ''})`
      : `[acx-b-m2][env] PG16 NOT RUN: actual server_version=${serverVersion} (mode=${mode}${image ? `, image=${image}` : ''})`);
    dbConfig = config;
    admin = new Client(config);
    admin.on('error', () => {});
    await admin.connect();
    // M2-6/M2-7 中断注入：复用 GAPA-R3-01.INTERRUPT 的 outbox 触发器 + gate。
    await admin.query('CREATE TABLE acx_b_m2_interrupt_gate (id integer PRIMARY KEY, mode text NOT NULL)');
    await admin.query("INSERT INTO acx_b_m2_interrupt_gate (id, mode) VALUES (1, 'off')");
    await admin.query(`
      CREATE FUNCTION acx_b_m2_interrupt_publish() RETURNS trigger
      LANGUAGE plpgsql AS $fn$
      DECLARE mode text;
      BEGIN
        IF NEW.event_type IS DISTINCT FROM 'asset.version.published.v1' THEN RETURN NEW; END IF;
        SELECT g.mode INTO mode FROM acx_b_m2_interrupt_gate g WHERE g.id = 1;
        IF mode IS DISTINCT FROM 'terminate' THEN RETURN NEW; END IF;
        LOOP
          PERFORM pg_sleep(0.05);
          SELECT g.mode INTO mode FROM acx_b_m2_interrupt_gate g WHERE g.id = 1;
          EXIT WHEN mode = 'kill';
        END LOOP;
        PERFORM pg_terminate_backend(pg_backend_pid());
        RAISE EXCEPTION 'acx-b-m2 pre-commit interrupt';
      END;
      $fn$
    `);
    await admin.query('CREATE TRIGGER acx_b_m2_interrupt_publish AFTER INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION acx_b_m2_interrupt_publish()');
    await pool.query(
      `INSERT INTO asset_type (code, display_name, schema_version, content_model, manifest_type, delivery_channels, lifecycle_policy, limits, status)
       VALUES ('acxbm2','ACX-B-M2','eaagp.acxbm2/v1','bounded_json',NULL,'[]'::jsonb,'{"requiresApproval":true}'::jsonb,'{}'::jsonb,'active')`,
    );
    await pool.query(
      `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
        ('operator','asset-version:*','ast.version.evaluate',NULL,'allow'),
        ('operator','asset-version:*','ast.version.approve',NULL,'allow'),
        ('operator','asset-version:*','ast.version.publish',NULL,'allow')`,
    );
    app = Fastify({
      logger: false,
      genReqId: (req) => String(req.headers['x-request-id'] ?? randomUUID()),
    });
    app.addHook('onRequest', async (req) => {
      const raw = req.headers['x-test-auth'];
      if (typeof raw === 'string') { req.auth = JSON.parse(raw); return; }
      if (req.headers['x-node']) {
        req.auth = { nodeId: String(req.headers['x-node']), tenantId: String(req.headers['x-node-tenant'] ?? 'tenant-a') };
        return;
      }
      if (req.headers['x-service']) {
        req.auth = { serviceId: String(req.headers['x-service']), serviceTenantId: String(req.headers['x-service-tenant'] ?? 'tenant-a') };
        return;
      }
      const tenantIds = String(req.headers['x-tenants'] ?? 'tenant-a').split(',').map((item) => item.trim()).filter(Boolean);
      req.auth = {
        userId: String(req.headers['x-principal'] ?? 'u.approver'),
        roles: String(req.headers['x-roles'] ?? 'mkt-grant-approver').split(',').map((item) => item.trim()).filter(Boolean),
        permissions: [],
        tenantIds,
        defaultTenantId: tenantIds[0] ?? null,
      };
    });
    registerSecApprovals(app, pool);
    registerAssets(app, pool);
    registerV1(app, pool);
    registerAssetProduction(app, pool);
    registerAssetIdentityRoutes(app, pool);
    await app.ready();
  });

  after(async () => {
    await app?.close().catch(() => {});
    await admin?.end().catch(() => {});
    await pool?.end().catch(() => {});
    await epg?.stop().catch(() => {});
    cleanupDocker();
    process.env.AUTH_DISABLED = previousAuthDisabled;
    try { writeEvidence(); } catch { /* 证据写失败不掩盖用例结果 */ }
    if (epg) {
      try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
    }
  });

  test('M2-1 正向一致：投影/生命周期事件/业务审计/审批消费引用同一事务且互相一致', async () => {
    const { assetId, versionId, digest } = await insertEvaluatedAsset('m21');
    const requestId = `acx-b-m2:m21:${randomUUID()}`;
    const created = await makeApproved({
      action: 'ast.version.publish', resource: versionId, assetVersionId: versionId, contentDigest: digest,
    });
    // 先确认审批已批准但尚未消费。
    const before = (await pool.query('SELECT status, consumed_at FROM approvals WHERE id=$1', [created.approvalId])).rows[0];
    assert.equal(before.status, 'APPROVED');
    assert.equal(before.consumed_at, null);

    const res = await publish(assetId, { approvalId: created.approvalId }, requestId);
    assert.equal(res.statusCode, 200, res.body);

    const facts = await readPublishFacts({ versionId, requestId, approvalId: created.approvalId });
    // 四类事实都存在。
    assert.equal(facts.version.lifecycle_state, 'PUBLISHED');
    assert.equal(facts.version.content_digest, digest);
    assert.equal(facts.events.length, 1);
    const event = facts.events[0];
    assert.equal(event.event_type, 'ASSET_VERSION_PUBLISHED');
    assert.equal(event.approval_id, created.approvalId);
    assert.equal(event.content_digest, digest);
    assert.equal(facts.audits.length, 1);
    const audit = facts.audits[0];
    assert.equal(audit.request_id, requestId);
    assert.equal(audit.resource_id, versionId);
    assert.equal(facts.approval.status, 'CONSUMED');
    assert.notEqual(facts.approval.consumed_at, null);
    assert.equal(facts.approval.consumed_asset_version_id, versionId);
    assert.equal(facts.approval.consumed_digest, digest);
    assert.equal(facts.approval.consumed_action, 'ast.version.publish');
    assert.equal(facts.approval.consumed_resource, versionId);
    assert.equal(facts.assetOutbox.length, 1);
    assert.equal(facts.approvalOutbox.length, 1);

    // 审批消费放行审计（authz_log）也在同一业务事务内。
    const consumeAudit = (await pool.query(
      `SELECT user_id, resource, action, data_scope, allowed, xmin::text AS txid
         FROM authz_log WHERE resource=$1 AND action='sec.approval.consume' ORDER BY id DESC LIMIT 1`,
      [`approval:${created.approvalId}`],
    )).rows[0];
    assert.ok(consumeAudit, 'approval consumption audit must exist');
    assert.equal(consumeAudit.allowed, true);
    assert.equal(JSON.parse(consumeAudit.data_scope).requestId, requestId);

    // “同一事务”以 PostgreSQL xmin（事务 id）证明：投影更新、事件、业务审计、审批更新、
    // 两类 outbox、审批消费审计都必须来自同一个 xid。
    const txids = {
      asset_version: facts.version.txid,
      lifecycle_event: event.txid,
      business_audit: audit.txid,
      approval: facts.approval.txid,
      asset_outbox: await txidOf("SELECT xmin FROM outbox_events WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.published.v1'", [versionId]),
      approval_outbox: await txidOf("SELECT xmin FROM outbox_events WHERE aggregate_type='approval' AND aggregate_id=$1 AND event_type='approval.consumed.v1'", [created.approvalId]),
      consume_audit: consumeAudit.txid,
    };
    const distinct = new Set(Object.values(txids));
    assert.equal(distinct.size, 1, `all four facts must share one tx id: ${JSON.stringify(txids)}`);

    m21 = { versionId, approvalId: created.approvalId, digest, requestId };
    evidence.cases['M2-1'] = {
      result: 'PASS',
      assetVersionId: versionId,
      approvalId: created.approvalId,
      requestId,
      txid: [...distinct][0],
      projection: { lifecycle_state: facts.version.lifecycle_state, content_digest: facts.version.content_digest },
      lifecycle_event: { event_id: event.event_id, event_type: event.event_type, approval_id: event.approval_id, content_digest: event.content_digest },
      business_audit: { event_id: audit.event_id, action: audit.action, outcome: audit.outcome, safe_reason_code: audit.safe_reason_code, request_id: audit.request_id, sequence: audit.sequence, event_hash: audit.event_hash },
      approval_consumption: { status: facts.approval.status, consumed_asset_version_id: facts.approval.consumed_asset_version_id, consumed_digest: facts.approval.consumed_digest, consumed_action: facts.approval.consumed_action },
      txids,
    };
  });

  test('M2-2 全缺席：发布门禁未放行时四类业务事实全部不存在，不得部分写入', async () => {
    // 2a：要求审批的类型没有提供 approvalId。路由在审批消费之前返回，不写任何发布业务事实。
    const noApproval = await insertEvaluatedAsset('m22-noapproval');
    const req1 = `acx-b-m2:m22:no-approval:${randomUUID()}`;
    const r1 = await publish(noApproval.assetId, {}, req1);
    assert.equal(r1.statusCode, 409, r1.body);
    assert.equal(r1.json().error.code, 'ASSET_APPROVAL_REQUIRED');
    const f1 = await readPublishFacts({ versionId: noApproval.versionId, requestId: req1, approvalId: null });
    assertPublishBusinessFactsAbsent(f1);
    assert.equal(f1.version.lifecycle_state, 'EVALUATED');
    assert.equal(f1.denyAudits.length, 0, 'no-approval rejection happens before approval consumption, so no DENY audit');
    const permit1 = (await pool.query(
      "SELECT count(*)::int AS n FROM asset_audit_event WHERE resource_id=$1 AND safe_reason_code='ASSET_SUBRESOURCE_PERMIT' AND request_id=$2",
      [noApproval.versionId, req1],
    )).rows[0].n;
    assert.ok(permit1 >= 1, 'authorization permit audit is written outside the business transaction');

    // 2b：审批真实存在但属于另一个租户，消费前失败关闭（对 tenant-a 不可见）。
    const invisible = await insertEvaluatedAsset('m22-invisible');
    const req2 = `acx-b-m2:m22:invisible:${randomUUID()}`;
    const foreign = await makeApproved(
      { action: 'ast.version.publish', resource: invisible.versionId, assetVersionId: invisible.versionId, contentDigest: invisible.digest },
      {
        tenantId: 'tenant-b',
        requester: 'u.requester-b',
        approvers: [user('u.approver.c', 'mkt-grant-approver', 'tenant-b'), user('u.approver.d', 'mkt-grant-approver', 'tenant-b')],
      },
    );
    const r2 = await publish(invisible.assetId, { approvalId: foreign.approvalId }, req2);
    assert.equal(r2.statusCode, 404, r2.body);
    assert.equal(r2.json().error.code, 'APPROVAL_NOT_FOUND');
    const f2 = await readPublishFacts({ versionId: invisible.versionId, requestId: req2, approvalId: foreign.approvalId });
    assertPublishBusinessFactsAbsent(f2);
    assert.equal(f2.version.lifecycle_state, 'EVALUATED');

    // 2b 的拒绝发生在审批消费内：事务外的 DENY 审计确实存在。它不是四类发布业务事实，
    // 这里显式计数并写明排除原因，避免把“全缺席”口径写成没有拒绝审计。
    assert.ok(f2.denyAudits.length >= 1, `cross-tenant denial must leave an out-of-tx DENY audit: ${JSON.stringify(f2.denyAudits)}`);
    assert.ok(f2.denyAudits.some((row) => row.safe_reason_code === 'APPROVAL_NOT_FOUND' && row.outcome === 'DENY'));
    assert.ok(f2.authzDenies.length >= 1, 'approval consume denial must be in authz_log');
    assert.ok(f2.authzDenies.some((row) => JSON.parse(row.data_scope).requestId === req2), 'authz_log denial must share the request id');

    evidence.cases['M2-2'] = {
      result: 'PASS',
      fourPublishBusinessFacts: ['projection', 'lifecycle_event', 'business_success_audit', 'approval_consumption_reference'],
      noApproval: {
        status: r1.statusCode, code: r1.json().error.code, versionId: noApproval.versionId, requestId: req1,
        lifecycle_state: f1.version.lifecycle_state, fourPublishBusinessFactsAbsent: true,
        authorizationPermitAuditRows: permit1, denialAuditRows: f1.denyAudits.length,
      },
      invisibleApproval: {
        status: r2.statusCode, code: r2.json().error.code, versionId: invisible.versionId, requestId: req2,
        lifecycle_state: f2.version.lifecycle_state, fourPublishBusinessFactsAbsent: true,
        denialAuditRows: f2.denyAudits.map((row) => ({ action: row.action, outcome: row.outcome, safe_reason_code: row.safe_reason_code, request_id: row.request_id, txid: row.txid })),
        authzDenyRows: f2.authzDenies.length,
      },
      note: 'ASSET_SUBRESOURCE_PERMIT 与 DENY 审计是授权/拒绝事实，在业务事务之外写入，不属于四类发布业务事实；2a 无 DENY（审批消费前返回），2b 有事务外 DENY（APPROVAL_NOT_FOUND），均不掩盖四类业务事实缺席。',
    };
  });

  test('M2-3 回滚原子性：Outbox 注入失败时四类事实整笔回滚，无孤儿', async () => {
    const target = await insertEvaluatedAsset('m23');
    const requestId = `acx-b-m2:m23:${randomUUID()}`;
    const created = await makeApproved({
      action: 'ast.version.publish', resource: target.versionId, assetVersionId: target.versionId, contentDigest: target.digest,
    });
    // 只对本次版本 aggregate 的 Outbox 写入注入失败：审批消费 outbox 已写、资产发布 outbox 失败，
    // 用来证明“中途失败”也能整笔回滚。
    await pool.query('CREATE TABLE IF NOT EXISTS acx_b_m2_outbox_block (aggregate_id TEXT PRIMARY KEY)');
    await pool.query(`
      CREATE OR REPLACE FUNCTION acx_b_m2_fail_outbox() RETURNS trigger
      LANGUAGE plpgsql AS $fn$
      BEGIN
        IF EXISTS (SELECT 1 FROM acx_b_m2_outbox_block WHERE aggregate_id = NEW.aggregate_id) THEN
          RAISE EXCEPTION 'acx-b-m2 injected outbox failure';
        END IF;
        RETURN NEW;
      END;
      $fn$
    `);
    await pool.query('DROP TRIGGER IF EXISTS acx_b_m2_fail_outbox ON outbox_events');
    await pool.query('CREATE TRIGGER acx_b_m2_fail_outbox BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION acx_b_m2_fail_outbox()');
    await pool.query('INSERT INTO acx_b_m2_outbox_block (aggregate_id) VALUES ($1)', [target.versionId]);
    let res;
    try {
      res = await publish(target.assetId, { approvalId: created.approvalId }, requestId);
    } finally {
      await pool.query('DELETE FROM acx_b_m2_outbox_block WHERE aggregate_id=$1', [target.versionId]);
    }
    assert.ok(res.statusCode >= 500, `publish must fail on injected outbox failure: ${JSON.stringify(res.body)}`);

    const facts = await readPublishFacts({ versionId: target.versionId, requestId, approvalId: created.approvalId });
    assertPublishBusinessFactsAbsent(facts);
    assert.equal(facts.version.lifecycle_state, 'EVALUATED', 'projection must roll back to EVALUATED');
    assert.equal(facts.version.content_digest, target.digest);
    const noOrphan = {
      // 只看业务发布审计，排除授权路径自己的 ASSET_SUBRESOURCE_PERMIT 审计（它在事务外）。
      businessAudit: (await pool.query(
        "SELECT count(*)::int AS n FROM asset_audit_event WHERE resource_id=$1 AND action='ast.version.publish' AND outcome='SUCCEEDED' AND safe_reason_code='ASSET_VERSION_PUBLISHED'",
        [target.versionId],
      )).rows[0].n,
      anyEvent: (await pool.query(
        "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'",
        [target.versionId],
      )).rows[0].n,
      publishOutbox: (await pool.query(
        `SELECT count(*)::int AS n FROM outbox_events
          WHERE (aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.published.v1')
             OR (aggregate_type='approval' AND aggregate_id=$2 AND event_type='approval.consumed.v1')`,
        [target.versionId, created.approvalId],
      )).rows[0].n,
    };
    assert.deepEqual(noOrphan, { businessAudit: 0, anyEvent: 0, publishOutbox: 0 });
    evidence.cases['M2-3'] = {
      result: 'PASS',
      assetVersionId: target.versionId,
      approvalId: created.approvalId,
      requestId,
      injectedFailure: 'BEFORE INSERT outbox_events for aggregate_id=asset version',
      response: { status: res.statusCode, code: res.json()?.error?.code ?? null },
      afterRollback: {
        lifecycle_state: facts.version.lifecycle_state,
        eventRows: facts.events.length,
        businessAuditRows: facts.audits.length,
        approvalStatus: facts.approval.status,
        approvalConsumedAt: facts.approval.consumed_at,
        assetOutboxRows: facts.assetOutbox.length,
        approvalOutboxRows: facts.approvalOutbox.length,
        orphanBusinessAudit: noOrphan.businessAudit,
      },
    };
  });

  test('M2-4 审计不可改写：append-only，无 UPDATE/DELETE，写入前后哈希/序号不变', async () => {
    // 静态：产品源码没有对 asset_audit_event 的 UPDATE/DELETE。
    const srcDir = join(HERE, '..', 'src');
    const offenders = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.(ts|mjs|js)$/.test(entry)) continue;
        const text = readFileSync(full, 'utf8');
        if (/UPDATE\s+asset_audit_event/i.test(text) || /DELETE\s+FROM\s+asset_audit_event/i.test(text)) offenders.push(full);
      }
    };
    walk(srcDir);
    assert.deepEqual(offenders, [], 'asset_audit_event must be append-only in application code');

    const before = await snapshotAuditChain();
    assert.ok(before.rows.length > 0, 'there must be audit rows before the append test');
    assertChainIntegrity(before.perChain);

    // 追加一次新的发布事实（新资产），只为制造新的审计行。
    const extra = await insertEvaluatedAsset('m24');
    const created = await makeApproved({
      action: 'ast.version.publish', resource: extra.versionId, assetVersionId: extra.versionId, contentDigest: extra.digest,
    });
    const res = await publish(extra.assetId, { approvalId: created.approvalId }, `acx-b-m2:m24:${randomUUID()}`);
    assert.equal(res.statusCode, 200, res.body);

    const after = await snapshotAuditChain();
    assertChainIntegrity(after.perChain);
    // 既有行逐字段不变。
    for (const [eventId, row] of before.byId) {
      assert.deepEqual(after.byId.get(eventId), row, `existing audit row ${eventId} must not change`);
    }
    const newRows = [...after.byId.values()].filter((row) => !before.byId.has(row.event_id));
    assert.ok(newRows.length > 0, 'the append test must create new audit rows');

    // 只在同 (chain_id, sequence) 上失败，证明序号不被复用/覆盖。
    const sample = after.rows[0];
    let duplicateRejected = false;
    let duplicateError = null;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO asset_audit_event
           (event_id, chain_id, sequence, tenant_id, actor_type, actor_id, action, resource_type, resource_id,
            outcome, safe_reason_code, request_id, trace_id, decision_id, policy_version, policy_digest,
            payload_hash, prev_event_hash, event_hash)
         VALUES ('acx-b-m2-duplicate', $1, $2, $3, 'service','acx-b-m2','ast.version.publish','asset_version',$4,
                 'SUCCEEDED','ACX_B_M2_DUP',$5,$5,'dec_local_none','v','d','sha256:x','sha256:y','sha256:z')`,
        [sample.chain_id, sample.sequence, sample.tenant_id, extra.versionId, `acx-b-m2:m24:dup:${randomUUID()}`],
      );
    } catch (error) {
      duplicateError = `${error?.code ?? 'NO_CODE'}: ${error?.message ?? error}`;
      duplicateRejected = error?.code === '23505';
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
    assert.equal(duplicateRejected, true, `duplicate (chain_id, sequence) must be rejected (${duplicateError})`);

    evidence.cases['M2-4'] = {
      result: 'PASS',
      static: { scannedDir: 'governance/src', updateOrDeleteStatements: offenders.length },
      auditRowsBefore: before.rows.length,
      auditRowsAfter: after.rows.length,
      existingRowsUnchanged: true,
      newRows: newRows.length,
      chainIntegrity: 'per-chain sequence contiguous and prev_event_hash links previous event_hash',
      duplicateSequenceRejected: duplicateRejected,
      duplicateError,
      beforeHashSample: before.rows.slice(0, 5).map((r) => ({ event_id: r.event_id, chain_id: r.chain_id, sequence: r.sequence, event_hash: r.event_hash, payload_hash: r.payload_hash })),
      afterHashSample: after.rows.filter((r) => before.byId.has(r.event_id)).slice(0, 5).map((r) => ({ event_id: r.event_id, chain_id: r.chain_id, sequence: r.sequence, event_hash: r.event_hash, payload_hash: r.payload_hash })),
    };
  });

  test('M2-5 引用完整：审批消费引用与生命周期/outbox 引用不悬空', async () => {
    // 发布路径不写 asset_version.approval_id（发布事实的审批引用在 asset_lifecycle_event.approval_id）。
    // 先断言这一点，再用实际写入的列/表做悬空检查，避免对该列做恒为 0 的空转检查。
    const publishedVersion = (await pool.query(
      'SELECT id, lifecycle_state, approval_id FROM asset_version WHERE id=$1', [m21.versionId],
    )).rows[0];
    assert.equal(publishedVersion.lifecycle_state, 'PUBLISHED');
    assert.equal(publishedVersion.approval_id, null, 'publish path does not write asset_version.approval_id; the publish reference is asset_lifecycle_event.approval_id');
    const m21Event = (await pool.query(
      "SELECT event_id, approval_id FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED' ORDER BY occurred_at DESC LIMIT 1",
      [m21.versionId],
    )).rows[0];
    assert.ok(m21Event?.approval_id, 'the PUBLISHED lifecycle event must carry the approval reference');
    assert.equal(m21Event.approval_id, m21.approvalId);

    // 实际会被写入的引用：事件 -> 审批、审批 -> 版本、outbox -> 审批/版本。
    const dangling = {
      eventApproval: (await pool.query(
        `SELECT count(*)::int AS n FROM asset_lifecycle_event e
          WHERE e.approval_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.id=e.approval_id)`,
      )).rows[0].n,
      approvalVersion: (await pool.query(
        `SELECT count(*)::int AS n FROM approvals a
          WHERE a.consumed_asset_version_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM asset_version av WHERE av.id=a.consumed_asset_version_id)`,
      )).rows[0].n,
      consumedIncomplete: (await pool.query(
        `SELECT count(*)::int AS n FROM approvals
          WHERE status='CONSUMED' AND (consumed_asset_version_id IS NULL OR consumed_at IS NULL OR consumed_digest IS NULL)`,
      )).rows[0].n,
      approvalOutbox: (await pool.query(
        `SELECT count(*)::int AS n FROM outbox_events o
          WHERE o.aggregate_type='approval' AND o.event_type='approval.consumed.v1'
            AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.id=o.aggregate_id)`,
      )).rows[0].n,
      assetEventOutbox: (await pool.query(
        `SELECT count(*)::int AS n FROM outbox_events o
          WHERE o.aggregate_type='asset_version' AND NOT EXISTS (SELECT 1 FROM asset_version av WHERE av.id=o.aggregate_id)`,
      )).rows[0].n,
    };
    for (const [name, count] of Object.entries(dangling)) {
      assert.equal(count, 0, `dangling reference detected: ${name}=${count}`);
    }
    // 避免检查空转：至少有一条事件带 approval_id（发布路径确实写了引用）。
    const eventRefs = (await pool.query(
      "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE approval_id IS NOT NULL",
    )).rows[0].n;
    assert.ok(eventRefs >= 1, 'the dangling check must not be vacuous: at least one event carries approval_id');

    // 具体一次发布：事件 -> 审批、审批 -> 版本、digest/action 全部能互相解析。
    const event = (await pool.query(
      `SELECT e.event_id, e.approval_id, e.content_digest, e.asset_version_id,
              a.id AS resolved_approval_id, a.status AS approval_status, a.consumed_asset_version_id, a.consumed_digest,
              a.consumed_action
         FROM asset_lifecycle_event e LEFT JOIN approvals a ON a.id=e.approval_id
        WHERE e.event_type='ASSET_VERSION_PUBLISHED' AND e.approval_id IS NOT NULL
        ORDER BY e.occurred_at DESC LIMIT 1`,
    )).rows[0];
    assert.ok(event, 'there must be at least one PUBLISHED event bound to an approval');
    assert.equal(event.resolved_approval_id, event.approval_id, 'event approval_id must resolve to an approvals row');
    assert.equal(event.approval_status, 'CONSUMED');
    assert.equal(event.consumed_asset_version_id, event.asset_version_id);
    assert.equal(event.consumed_digest, event.content_digest);
    assert.equal(event.consumed_action, 'ast.version.publish');

    // APPROVED 路径才写 asset_version.approval_id：新增正向子例，证明该列在适用处写入且可解析。
    const approved = await insertEvaluatedAsset('m25-approved');
    const approvedBinding = await makeApproved({
      action: 'ast.version.approve', resource: approved.versionId, assetVersionId: approved.versionId, contentDigest: approved.digest,
    });
    const approvedReq = `acx-b-m2:m25:approved:${randomUUID()}`;
    const res = await transition(approved.versionId, {
      to: 'APPROVED', approvalId: approvedBinding.approvalId, reason: 'acx-b-m2 M2-5 approved reference',
    }, approvedReq);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().state, 'APPROVED');
    assert.equal(res.json().approvalId, approvedBinding.approvalId);
    const approvedRow = (await pool.query(
      `SELECT av.approval_id, a.id AS resolved_approval_id, a.status
         FROM asset_version av LEFT JOIN approvals a ON a.id=av.approval_id
        WHERE av.id=$1`, [approved.versionId],
    )).rows[0];
    assert.equal(approvedRow.approval_id, approvedBinding.approvalId);
    assert.equal(approvedRow.resolved_approval_id, approvedBinding.approvalId, 'asset_version.approval_id must resolve to an approvals row');
    assert.equal(approvedRow.status, 'CONSUMED');
    const approvedDangling = (await pool.query(
      `SELECT count(*)::int AS n FROM asset_version av
        WHERE av.approval_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.id=av.approval_id)`,
    )).rows[0].n;
    const approvedBound = (await pool.query(
      "SELECT count(*)::int AS n FROM asset_version WHERE approval_id IS NOT NULL",
    )).rows[0].n;
    assert.ok(approvedBound >= 1, 'APPROVED path must write asset_version.approval_id');
    assert.equal(approvedDangling, 0);

    evidence.cases['M2-5'] = {
      result: 'PASS',
      publishReference: {
        versionId: m21.versionId,
        assetVersionApprovalId: publishedVersion.approval_id,
        lifecycleEventApprovalId: m21Event.approval_id,
        note: 'publish 路径不写 asset_version.approval_id；发布事实的审批引用以 asset_lifecycle_event.approval_id 为准。',
      },
      danglingCounts: dangling,
      lifecycleEventsWithApprovalId: eventRefs,
      approvedPath: {
        versionId: approved.versionId,
        approvalId: approvedBinding.approvalId,
        requestId: approvedReq,
        assetVersionApprovalId: approvedRow.approval_id,
        resolvedApprovalId: approvedRow.resolved_approval_id,
        approvalStatus: approvedRow.status,
        rowsWithApprovalId: approvedBound,
        danglingRows: approvedDangling,
      },
      resolvedEvent: {
        event_id: event.event_id,
        approval_id: event.approval_id,
        status: event.approval_status,
        asset_version_id: event.asset_version_id,
        content_digest: event.content_digest,
        consumed_action: event.consumed_action,
      },
    };
  });

  test('M2-6 提交前/后中断：四类事实全无或全有，不得部分写入', async () => {
    // ---- 6a 提交前中断：outbox AFTER INSERT 触发器在 COMMIT 前 kill 本后端 ----
    const pre = await insertEvaluatedAsset('m26-pre');
    const preApproval = await makeApproved({
      action: 'ast.version.publish', resource: pre.versionId, assetVersionId: pre.versionId, contentDigest: pre.digest,
    });
    const preReq = `acx-b-m2:m26:pre:${randomUUID()}`;
    await setInterruptGate('terminate');
    const pending = publish(pre.assetId, { approvalId: preApproval.approvalId }, preReq);
    let holding;
    let sawSleep = false;
    let during;
    let preHttpStatus;
    const finishedTooSoon = pending.then((res) => {
      if (sawSleep) return res;
      throw new Error(`publish returned before the pre-commit interrupt: ${res.statusCode} ${JSON.stringify(res.body)}`);
    });
    try {
      holding = await Promise.race([waitForSleepingPublish(), finishedTooSoon]);
      sawSleep = true;
      during = await readPublishFacts({ versionId: pre.versionId, requestId: preReq, approvalId: preApproval.approvalId });
      assertPublishBusinessFactsAbsent(during);
      await setInterruptGate('kill');
      const failed = await pending;
      preHttpStatus = failed.statusCode;
      assert.ok(failed.statusCode >= 500, JSON.stringify(failed.body));
    } finally {
      await setInterruptGate('kill').catch(() => {});
      await pending.catch(() => {});
      await setInterruptGate('off').catch(() => {});
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    const afterPre = await readPublishFacts({ versionId: pre.versionId, requestId: preReq, approvalId: preApproval.approvalId });
    assertPublishBusinessFactsAbsent(afterPre);
    assert.equal(afterPre.version.lifecycle_state, 'EVALUATED');
    assert.equal(afterPre.approval.status, 'APPROVED');
    assert.equal(afterPre.approval.consumed_at, null);
    assert.equal(afterPre.approval.consumed_asset_version_id, null);
    assert.equal(await packageReleaseCount(), 0, 'pre-commit interrupt must not create package_release');

    // ---- 6b 提交后中断：COMMIT 已返回，再销毁连接 ----
    const post = await insertEvaluatedAsset('m26-post');
    const postApproval = await makeApproved({
      action: 'ast.version.publish', resource: post.versionId, assetVersionId: post.versionId, contentDigest: post.digest,
    });
    const postReq = `acx-b-m2:m26:post:${randomUUID()}`;
    const commit = await commitPublishFactsThenDrop(post, postApproval, postReq);
    const afterPost = await readPublishFacts({ versionId: post.versionId, requestId: postReq, approvalId: postApproval.approvalId });
    assert.equal(afterPost.version.lifecycle_state, 'PUBLISHED');
    assert.equal(afterPost.events.length, 1);
    assert.equal(afterPost.audits.length, 1);
    assert.equal(afterPost.approval.status, 'CONSUMED');
    assert.equal(afterPost.approval.consumed_asset_version_id, post.versionId);
    assert.equal(afterPost.approval.consumed_digest, post.digest);
    assert.equal(afterPost.approval.consumed_action, 'ast.version.publish');
    assert.equal(afterPost.assetOutbox.length, 1);
    assert.equal(afterPost.approvalOutbox.length, 1);
    const postTxids = factTxids(afterPost);
    assert.equal(new Set(Object.values(postTxids)).size, 1, `all four post-commit facts must share one tx: ${JSON.stringify(postTxids)}`);
    assert.equal(await packageReleaseCount(), 0, 'post-commit interrupt must not create package_release');

    m26 = { pre, preApproval, preReq, holding, during, afterPre, preHttpStatus, post, postApproval, postReq, commit, afterPost, postTxids };
    evidence.cases['M2-6'] = {
      result: 'PASS',
      preCommit: {
        injection: 'AFTER INSERT outbox trigger -> pg_terminate_backend(pg_backend_pid()) before COMMIT',
        txid: holding?.txid ?? null,
        backendPid: holding?.pid ?? null,
        httpStatus: preHttpStatus,
        duringOpenTransaction: {
          lifecycle_state: during?.version?.lifecycle_state ?? null,
          events: during?.events.length ?? null,
          businessAudits: during?.audits.length ?? null,
          approvalStatus: during?.approval?.status ?? null,
          assetOutbox: during?.assetOutbox.length ?? null,
          approvalOutbox: during?.approvalOutbox.length ?? null,
        },
        afterInterrupt: {
          lifecycle_state: afterPre.version.lifecycle_state,
          events: afterPre.events.length,
          businessAudits: afterPre.audits.length,
          approvalStatus: afterPre.approval.status,
          approvalConsumedAt: afterPre.approval.consumed_at,
          assetOutbox: afterPre.assetOutbox.length,
          approvalOutbox: afterPre.approvalOutbox.length,
          fourFactsAbsent: true,
        },
      },
      postCommit: {
        injection: 'dedicated connection writes all four facts -> COMMIT -> destroy socket',
        txid: commit?.txid ?? null,
        backendPid: commit?.pid ?? null,
        lifecycle_state: afterPost.version.lifecycle_state,
        events: afterPost.events.length,
        businessAudits: afterPost.audits.length,
        approvalStatus: afterPost.approval.status,
        approvalConsumedAssetVersionId: afterPost.approval.consumed_asset_version_id,
        assetOutbox: afterPost.assetOutbox.length,
        approvalOutbox: afterPost.approvalOutbox.length,
        fourFactsPresent: true,
        fourFactsSameTx: postTxids,
      },
      note: '提交前中断四类全无；提交后中断四类全有。两者都没有部分写入。',
    };
  });

  test('M2-7 中断不导致审计改写/重复消费：event_hash/sequence 与审批消费引用前后一致', async () => {
    // ---- 7a 提交前中断后同键重试：只消费一次、只写一份，既有审计行不变 ----
    const chainBeforePre = await snapshotAuditChain();
    const preRetryReq = `acx-b-m2:m27:pre-retry:${randomUUID()}`;
    const retry1 = await publish(m26.pre.assetId, { approvalId: m26.preApproval.approvalId }, preRetryReq);
    assert.equal(retry1.statusCode, 200, retry1.body);
    const afterPreRetry = await readPublishFacts({ versionId: m26.pre.versionId, requestId: preRetryReq, approvalId: m26.preApproval.approvalId });
    assert.equal(afterPreRetry.events.length, 1);
    assert.equal(afterPreRetry.audits.length, 1);
    assert.equal(afterPreRetry.approval.status, 'CONSUMED');
    assert.equal(afterPreRetry.approval.consumed_asset_version_id, m26.pre.versionId);
    assert.equal(afterPreRetry.approval.consumed_digest, m26.pre.digest);
    assert.equal(afterPreRetry.assetOutbox.length, 1);
    assert.equal(afterPreRetry.approvalOutbox.length, 1);
    const preAudit = afterPreRetry.audits[0];
    const preConsumedAt = afterPreRetry.approval.consumed_at;
    const preEventId = afterPreRetry.events[0].event_id;
    const chainAfterPreRetry = await snapshotAuditChain();
    for (const [eventId, row] of chainBeforePre.byId) {
      assert.deepEqual(chainAfterPreRetry.byId.get(eventId), row, `pre-interrupt retry must not rewrite existing audit row ${eventId}`);
    }
    assertChainIntegrity(chainAfterPreRetry.perChain);

    const retry2 = await publish(m26.pre.assetId, { approvalId: m26.preApproval.approvalId }, `acx-b-m2:m27:pre-replay:${randomUUID()}`);
    assert.equal(retry2.statusCode, 200, retry2.body);
    const afterPreReplay = await readPublishFacts({ versionId: m26.pre.versionId, requestId: preRetryReq, approvalId: m26.preApproval.approvalId });
    assert.equal(afterPreReplay.events.length, 1);
    assert.equal(afterPreReplay.events[0].event_id, preEventId);
    assert.equal(afterPreReplay.audits.length, 1);
    assert.equal(afterPreReplay.audits[0].event_id, preAudit.event_id);
    assert.equal(afterPreReplay.audits[0].event_hash, preAudit.event_hash);
    assert.equal(afterPreReplay.audits[0].sequence, preAudit.sequence);
    assert.equal(String(afterPreReplay.approval.consumed_at), String(preConsumedAt));
    assert.equal(afterPreReplay.approval.consumed_asset_version_id, m26.pre.versionId);
    assert.equal(afterPreReplay.assetOutbox.length, 1);
    assert.equal(afterPreReplay.approvalOutbox.length, 1);
    const chainAfterPreReplay = await snapshotAuditChain();
    for (const [eventId, row] of chainAfterPreRetry.byId) {
      assert.deepEqual(chainAfterPreReplay.byId.get(eventId), row, `pre-interrupt replay must not rewrite existing audit row ${eventId}`);
    }

    // ---- 7b 提交后中断再重放：不重复消费、不改写 ----
    const chainBeforePost = await snapshotAuditChain();
    const postFactsBefore = await readPublishFacts({ versionId: m26.post.versionId, requestId: m26.postReq, approvalId: m26.postApproval.approvalId });
    const postAudit = postFactsBefore.audits[0];
    const postConsumedAt = postFactsBefore.approval.consumed_at;
    const postEventId = postFactsBefore.events[0].event_id;
    const replay = await publish(m26.post.assetId, { approvalId: m26.postApproval.approvalId }, `acx-b-m2:m27:post-replay:${randomUUID()}`);
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.json().idempotentReplay, true, 'post-commit replay must be idempotent');
    const afterPostReplay = await readPublishFacts({ versionId: m26.post.versionId, requestId: m26.postReq, approvalId: m26.postApproval.approvalId });
    assert.equal(afterPostReplay.events.length, 1);
    assert.equal(afterPostReplay.events[0].event_id, postEventId);
    assert.equal(afterPostReplay.audits.length, 1);
    assert.equal(afterPostReplay.audits[0].event_id, postAudit.event_id);
    assert.equal(afterPostReplay.audits[0].event_hash, postAudit.event_hash);
    assert.equal(afterPostReplay.audits[0].sequence, postAudit.sequence);
    assert.equal(afterPostReplay.approval.status, 'CONSUMED');
    assert.equal(String(afterPostReplay.approval.consumed_at), String(postConsumedAt));
    assert.equal(afterPostReplay.approval.consumed_asset_version_id, m26.post.versionId);
    assert.equal(afterPostReplay.approval.consumed_action, 'ast.version.publish');
    assert.equal(afterPostReplay.assetOutbox.length, 1);
    assert.equal(afterPostReplay.approvalOutbox.length, 1);
    const chainAfterPost = await snapshotAuditChain();
    for (const [eventId, row] of chainBeforePost.byId) {
      assert.deepEqual(chainAfterPost.byId.get(eventId), row, `post-interrupt replay must not rewrite existing audit row ${eventId}`);
    }
    assertChainIntegrity(chainAfterPost.perChain);

    evidence.cases['M2-7'] = {
      result: 'PASS',
      preCommitRetry: {
        beforeRetry: {
          lifecycle_state: m26.afterPre.version.lifecycle_state,
          events: m26.afterPre.events.length,
          businessAudits: m26.afterPre.audits.length,
          approvalStatus: m26.afterPre.approval.status,
        },
        afterRetry: {
          events: afterPreRetry.events.length,
          businessAudits: afterPreRetry.audits.length,
          approvalStatus: afterPreRetry.approval.status,
          consumedAssetVersionId: afterPreRetry.approval.consumed_asset_version_id,
          assetOutbox: afterPreRetry.assetOutbox.length,
          approvalOutbox: afterPreRetry.approvalOutbox.length,
        },
        businessAudit: { event_id: preAudit.event_id, sequence: preAudit.sequence, event_hash: preAudit.event_hash },
        replayNoDuplicate: true,
        existingAuditRowsUnchanged: true,
      },
      postCommitReplay: {
        beforeReplay: {
          events: postFactsBefore.events.length,
          businessAudits: postFactsBefore.audits.length,
          approvalStatus: postFactsBefore.approval.status,
          consumedAt: postConsumedAt,
        },
        idempotentReplay: replay.json().idempotentReplay,
        businessAudit: { event_id: postAudit.event_id, sequence: postAudit.sequence, event_hash: postAudit.event_hash },
        approvalConsumedAtUnchanged: String(afterPostReplay.approval.consumed_at) === String(postConsumedAt),
        assetOutbox: afterPostReplay.assetOutbox.length,
        approvalOutbox: afterPostReplay.approvalOutbox.length,
        existingAuditRowsUnchanged: true,
      },
      note: '中断后重试/重放都没有改写既有审计行，也没有第二次审批消费；event_hash/sequence 与审批消费引用前后一致。',
    };
  });
});
