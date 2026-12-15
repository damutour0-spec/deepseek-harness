// EAAGP-PHASE2-P1 / P1-4 Context Provider 测试夹具（fixture）。
// 真实性边界：Embedded Postgres + Fastify inject；Provider 后端为 P1-3 进程内确定性 mock（真实 RAGFlow NOT RUN，待 O-02）。
// 本文件只准备 P1-4 需要的表/行，不注册 P1-3 Knowledge 路由（避免跨卡耦合）。
import { readFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootEmbeddedPostgres } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import Fastify from 'fastify';

import { registerContextStudio } from '../src/context-studio.ts';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const TENANT = 'tenant-a';
export const OTHER_TENANT = 'tenant-b';

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

export async function applyFile(client, file) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
  const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
  for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
}

export async function applyAllMigrations(client) {
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) await applyFile(client, file);
  return migrations;
}

/** 独立临时库 + 仅 P1-4 Context Studio 路由的 app。 */
export async function startContextTestEnv({ database = 'p1_context_test', pgPrefix = 'p1ctx' } = {}) {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'p1-context-test-'));
  const port = await freePort();
  const pgDir = join(HERE, `../.pgdata-${pgPrefix}-${process.pid}`);
  const base = { user: 'mfg', password: 'mfg', persistent: false };
  let epg;
  try {
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: pgDir,
      port,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
  } catch (error) {
    const detail = `${error?.message ?? ''}`;
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: `${pgDir}-sqlascii`,
      port: await freePort(),
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  const activePort = epg.options.port;
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port: activePort, user: 'mfg', password: 'mfg', database });
  await client.connect();
  const migrations = await applyAllMigrations(client);
  const pool = new Pool({ host: 'localhost', port: activePort, user: 'mfg', password: 'mfg', database, max: 6 });
  const app = Fastify({ logger: false });
  registerContextStudio(app, pool);
  await app.ready();
  const shutdown = async () => {
    await app.close().catch(() => {});
    await pool.end().catch(() => {});
    await client.end().catch(() => {});
    await epg.stop().catch(() => {});
  };
  return { epg, pool, client, app, port: activePort, pgDir, migrations, shutdown };
}

export function callJson(app, method, url, payload, headers = {}) {
  return app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload, headers: { 'content-type': 'application/json', ...headers } }),
    ...(payload === undefined && Object.keys(headers).length ? { headers } : {}),
  }).then((response) => {
    let body = null;
    try { body = response.body ? JSON.parse(response.body) : null; } catch { body = response.body; }
    return { status: response.statusCode, body, headers: response.headers };
  });
}

/** 种子：Policy（PDP 显式 allow/deny 行）。 */
export async function seedPolicy(env, { subject = 'context-runner', resource, action = 'context.resolve', dataScope = TENANT, effect = 'allow' }) {
  const { rows } = await env.pool.query(
    'INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [subject, resource, action, dataScope, effect],
  );
  return rows[0];
}

/** 种子：ACTIVE Grant + 开口 Session（契约 P2/P6 所需的真实行）。 */
export async function seedSessionAndGrant(env, {
  sessionId = 'ses.ctx.1',
  grantId = 'grant.ctx.1',
  tenantId = TENANT,
  sessionStatus = 'ACTIVE',
  grantStatus = 'ACTIVE',
  grantExpiresAt = null,
} = {}) {
  await env.pool.query(
    `INSERT INTO market_grant
       (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, revision_no, revision_digest,
        role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest,
        environment_constraints, requested_by, purpose, idempotency_key, create_request_digest,
        approval_id, approval_payload_hash, expires_at)
     VALUES ($1,$2,$3,'ORG_POSITION','{"orgPositionIds":["pos.ctx"]}'::jsonb,'sha256:subject','listing.ctx','1','sha256:revision',
        'rp.ctx','sha256:package','release.ctx','sha256:release','{"contexts":[]}'::jsonb,'sha256:capabilities',
        '{}'::jsonb,'{"userId":"ctx-user"}'::jsonb,'p1-4 fixture',$5,$6,
        $7,'sha256:approval',$4)`,
    [grantId, tenantId, grantStatus, grantExpiresAt, `${grantId}-idem`, `sha256:grant-request-${grantId}`, `${grantId}-approval`],
  );
  await env.pool.query(
    `INSERT INTO market_session
       (session_id, tenant_id, status, principal_user_id, org_position_id, listing_id, grant_id, release_id,
        release_manifest_id, release_manifest_digest, resolved_version, resource_id, resource_tenant_id,
        attestation_digest, purpose, idempotency_key, create_request_digest, session_manifest_id, manifest_digest, lease_id)
     VALUES ($1,$2,$3,'ctx-user','pos.ctx','listing.ctx',$4,'release.ctx','rm.ctx','sha256:rm','{}'::jsonb,
        'dsh-res-1',$2,'sha256:attestation','p1-4 fixture',$5,$6,
        'sm.ctx.1','sha256:manifest','lease.ctx.1')`,
    [sessionId, tenantId, sessionStatus, grantId, `${sessionId}-idem`, `sha256:session-request-${sessionId}`],
  );
  return { sessionId, grantId, tenantId };
}

/** 常用 principal：服务身份 + context-runner 角色 + provider scope。 */
export function contextPrincipal(overrides = {}) {
  return {
    kind: 'service',
    subjectId: 'svc.ctx-runner',
    userId: 'svc.ctx-runner',
    roles: ['context-runner'],
    scopes: ['ctx.work'],
    tenantId: TENANT,
    ...overrides,
  };
}

/** 注册一个带资产绑定的 request-facts Provider（返回 API body）。 */
export function boundProviderBody(overrides = {}) {
  return {
    id: 'cp.mfg-order-context',
    name: 'Manufacturing order context',
    sourceKind: 'request-facts',
    supportedScopes: ['ctx.work'],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    assetId: 'context.mfg-order',
    assetVersion: '1.2.0',
    providerRef: 'mfg-order-context@1.2.0',
    tenantId: TENANT,
    publish: true,
    ...overrides,
  };
}
