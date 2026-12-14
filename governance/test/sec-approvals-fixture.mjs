// TC-P1-IMPL-SEC-01：SEC 审批接口测试公共夹具（真实 PostgreSQL，embedded-postgres；不是测试文件本身）。
// 数据目录按 pid + 随机后缀唯一（.pgdata-test-sec-approvals-*），动态端口；写法同 sec-resource-revocation.test.mjs。
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { approvalPayloadHash, registerSecApprovals } from '../src/sec-approvals.ts';

const USER = 'mfg';
const PASS = 'mfg';
const D = (c) => `sha256:${c.repeat(64)}`;

async function freePort() {
  if (process.env.TEST_PG_PORT_SEC_APPROVALS) return Number(process.env.TEST_PG_PORT_SEC_APPROVALS);
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

export async function startDb(tag) {
  const port = await freePort();
  const dataDir = `.pgdata-test-sec-approvals-${tag}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const db = `mfg_sec_approvals_${tag.replace(/[^a-z0-9]/g, '_')}`;
  const epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(db);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: db });
  await client.connect();
  await runMigrations(client);
  await client.end();
  const pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: db, max: 6 });
  const stop = async () => {
    await pool.end().catch(() => {});
    await epg.stop().catch(() => {});
    // 只清理本次运行自己的数据目录。Windows 上 postgres 退出后句柄可能晚释放：重试，仍失败则告警不判红。
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[sec-approvals] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  };
  return { pool, port, db, dataDir, stop, connect: () => new Client({ host: 'localhost', port, user: USER, password: PASS, database: db }) };
}

const list = (value, fallback) => String(value ?? fallback).split(',').map((item) => item.trim()).filter(Boolean);

/**
 * 认证头约定：x-noauth → 不带身份；x-node → 节点；x-service → 服务（x-service-tenant）；
 * 其余为 SSO 用户：x-principal / x-roles / x-tenants / x-permissions。
 */
export async function makeApp(pool, options = {}) {
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    // AUTH_DISABLED 口径同 index.ts:74：所有请求都注入 dev admin，不带 tenantIds。
    if (options.devAuth) { req.auth = { userId: 'dev', roles: ['admin'] }; return; }
    if (req.headers['x-noauth']) { req.auth = undefined; return; }
    if (req.headers['x-node']) { req.auth = { nodeId: String(req.headers['x-node']), tenantId: String(req.headers['x-node-tenant'] ?? 'tenant-a') }; return; }
    if (req.headers['x-service']) { req.auth = { serviceId: String(req.headers['x-service']), serviceTenantId: String(req.headers['x-service-tenant'] ?? 'tenant-a') }; return; }
    const tenantIds = list(req.headers['x-tenants'], 'tenant-a');
    req.auth = {
      userId: String(req.headers['x-principal'] ?? 'u.approver'),
      roles: list(req.headers['x-roles'], 'mkt-grant-approver'),
      permissions: list(req.headers['x-permissions'], ''),
      tenantIds,
      defaultTenantId: tenantIds[0] ?? null,
    };
  });
  registerSecApprovals(app, pool);
  await app.ready();
  return app;
}

export const svc = { 'x-service': 'sec', 'x-service-tenant': 'tenant-a' };
export const user = (principal, roles = 'mkt-grant-approver', tenants = 'tenant-a') => ({ 'x-principal': principal, 'x-roles': roles, 'x-tenants': tenants });

const caps = () => ({
  skills: [{ skillId: 'skill.quality.anomaly-analysis', version: '1.4.0', contentDigest: D('1') }],
  tools: [{ toolId: 'tool.mes.read_workorder', version: '2.1.0', schemaDigest: D('2'), executionMode: 'CONNECTOR' }],
  contexts: [{ contextRef: 'ctx.quality.workorder', version: '1.0.0' }],
  dataScopes: ['QMS-READ'],
});

/** grant proposal（usage-grant-contract.md §5.1 + 勘误 E-3：evaluationRunId / evaluationDigest 必含键）。 */
export const grantPayload = (over = {}) => ({
  schemaVersion: 'eaagp.grant-proposal/v1',
  tenantId: 'tenant-a',
  subject: { type: 'ORG_POSITION', orgPositionIds: ['pos.quality.analyst'], orgPositionDigest: D('3') },
  listingId: 'lst_001', revisionNo: 3, revisionDigest: D('4'),
  rolePackageId: 'rpkg_001', packageDigest: D('5'), releaseId: 'rel_001', releaseContentDigest: D('6'),
  evaluationRunId: 'evr_001', evaluationDigest: D('7'),
  allowedCapabilities: caps(), capabilityDigest: D('8'),
  environmentConstraints: { tenantId: 'tenant-a', registeredResourceRequired: true },
  purpose: '质量部分析岗日常异常分析', expiresAt: null,
  ...over,
});

/** subscription proposal v1.1（automation-subscription-contract.md:264-270，勘误 E-9）。 */
export const subscriptionPayload = (over = {}) => ({
  schemaVersion: 'eaagp.subscription-proposal/v1.1',
  tenantId: 'tenant-a',
  subject: { type: 'ORG_POSITION', orgPositionIds: ['pos.quality.analyst'] }, subjectDigest: D('a'),
  owner: { userId: 'u.owner' },
  listing: { listingId: 'lst_001' }, listingRef: { revisionNo: 3, revisionDigest: D('b') },
  source: { rolePackageId: 'rpkg_001' }, trigger: { type: 'SCHEDULE', cron: '0 * * * *' },
  taskTemplate: { instructions: '巡检' }, templateDigest: D('c'),
  allowedCapabilities: caps(), capabilityDigest: D('d'),
  priorityClass: 'P2', poolSelector: { mode: 'POOL', poolId: 'pool.quality' },
  dispatchPolicy: {}, quotas: {}, outputTarget: {}, failurePolicy: {}, reviewPolicy: { mode: 'NONE' },
  ...over,
});

/** listing review proposal（契约 §4.1）。 */
export const listingPayload = (over = {}) => ({
  schemaVersion: 'eaagp.listing-review-proposal/v1',
  tenantId: 'tenant-a', listingId: 'lst_001', revisionNo: 1, revisionDigest: D('e'),
  source: { rolePackageId: 'rpkg_001', packageDigest: D('5'), releaseId: 'rel_001', releaseContentDigest: D('6'), evaluationRunId: 'evr_001', evaluationDigest: D('7'), evaluationStatus: 'PASSED' },
  capabilityManifestDigest: D('f'), riskProfileDigest: null, dataScopes: ['QMS-READ'], visibility: 'TENANT', purpose: '上架',
  ...over,
});

let seq = 0;
export const grantRef = () => `agr.01J${Date.now().toString(36)}${(seq++).toString(36)}`;

/** 经 HTTP（sec 服务身份）创建一条 grant 审批；requester 为 service:sec。 */
export async function createGrantHttp(app, over = {}, payloadOver = {}) {
  const payload = grantPayload(payloadOver);
  const res = await app.inject({
    method: 'POST', url: '/api/v1/approvals', headers: svc,
    payload: { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload, payloadHash: approvalPayloadHash(payload), ...over },
  });
  return res;
}

export async function nonceFor(app, approvalId, headers) {
  const res = await app.inject({ method: 'POST', url: `/api/v1/approvals/${approvalId}/decision-nonce`, headers });
  return res;
}

export async function authzRows(pool, resourceLike) {
  const { rows } = await pool.query('SELECT user_id, resource, action, data_scope, allowed FROM authz_log WHERE resource LIKE $1 ORDER BY id', [resourceLike]);
  return rows.map((r) => ({ ...r, scope: JSON.parse(r.data_scope ?? '{}') }));
}
