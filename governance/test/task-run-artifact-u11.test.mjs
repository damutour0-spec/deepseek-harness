// U-11：task_run_artifact 迁移、run.task.read 元数据、产物字节拒绝、来源撤权→Candidate Blocked。
// 每个用例自行创建并销毁一套空的 embedded PostgreSQL（全量迁移后写入夹具）。
// 不读取外部 DATABASE_URL，也不连接共享库：共享非空库会在 role.u11 上唯一冲突。
// 不读取 task_run.result，不声明 E2，不调用未登记的 run.artifact.read。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import test, { after, before, describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { bootEmbeddedPostgres } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { actionEntry } from '../src/action-registry.ts';
import { registerCandidateGovernanceRoutes } from '../src/candidates/routes.ts';
import { ROUTE_SECURITY } from '../src/route-security.ts';
import { registerTaskRunArtifactRoutes } from '../src/task-run-artifact.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const USER = 'u11';
const PASS = 'u11';
const DB = 'u11';
const TENANT = 'tenant_u11_a';
const DIGEST = `sha256:${'ab'.repeat(32)}`;
const DIGEST_B = `sha256:${'cd'.repeat(32)}`;
const REF = 'artifact://run.u11.read/body';
const SENTINEL = 'RESULT_SENTINEL_SHOULD_NOT_LEAK';

const operatorA = { userId: 'u.op', roles: ['operator'], tenantIds: [TENANT], defaultTenantId: TENANT, permissions: ['run.task.read'] };
const adminA = { userId: 'u.admin', roles: ['admin'], tenantIds: [TENANT], defaultTenantId: TENANT };
const ownerA = { userId: 'u.owner', roles: ['viewer'], tenantIds: [TENANT], defaultTenantId: TENANT };
const viewerA = { userId: 'u.viewer', roles: ['viewer'], tenantIds: [TENANT], defaultTenantId: TENANT };
const deniedA = { userId: 'u.deny', roles: ['run_operator'], tenantIds: [TENANT], defaultTenantId: TENANT };
const otherTenant = { userId: 'u.other', roles: ['operator'], tenantIds: ['tenant_u11_b'], defaultTenantId: 'tenant_u11_b' };

const previousAuth = process.env.AUTH_DISABLED;
const previousDatabaseUrl = process.env.DATABASE_URL;

let pool;
let call;

function restoreProcessEnv(savedUrl, savedAuth) {
  if (savedUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = savedUrl;
  if (savedAuth === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = savedAuth;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function isAddrInUse(error) {
  return /EADDRINUSE|already in use/i.test(`${error?.code ?? ''} ${error?.message ?? ''}`);
}

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  assert.ok(migrations.includes('migration-v65-task-run-artifact.sql'));
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

async function reapplyArtifactMigration(client) {
  const artifactSql = readFileSync(fileURLToPath(new URL('../db/migration-v65-task-run-artifact.sql', import.meta.url)), 'utf8');
  assert.equal(artifactSql.includes('DO $$'), false);
  assert.equal(/create\s+function/i.test(artifactSql), false);
  const again = artifactSql.replace(/--[^\n]*/g, '').split(';').map((part) => part.trim()).filter(Boolean);
  for (const statement of again) await client.query(statement);
}

async function seed(client) {
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.u11','U11 Role',$1,'active')`, [TENANT]);
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest)
     VALUES ('rp.u11','role.u11','1.0.0','{}','{}','{}',$1)`,
    [`sha256:${'1'.repeat(64)}`],
  );
  await client.query(`INSERT INTO node (id, name, tenant_id) VALUES ('node.u11','U11 node',$1)`, [TENANT]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status) VALUES ('ri.u11','node.u11','ready')`);
  await client.query(
    `INSERT INTO task_run (id, runtime_instance_id, role_package_id, status, input, result)
     VALUES ('run.u11.read','ri.u11','rp.u11','completed',$1::jsonb,$2::jsonb)`,
    [JSON.stringify({ leak: SENTINEL }), JSON.stringify({ leak: SENTINEL })],
  );
  await client.query(
    `INSERT INTO task_run_artifact (run_id, digest, ref, retention, classification)
     VALUES ('run.u11.read',$1,$2,'standard','internal'), ('run.u11.read',$3,'artifact://run.u11.read/other','session','confidential')`,
    [DIGEST, REF, DIGEST_B],
  );
  await client.query(
    `INSERT INTO task_run (id, runtime_instance_id, role_package_id, status, result)
     VALUES ('run.u11.empty','ri.u11','rp.u11','completed',$1::jsonb)`,
    [JSON.stringify({ leak: SENTINEL })],
  );
  await client.query(
    `INSERT INTO task_run (id, runtime_instance_id, role_package_id, status) VALUES ('run.u11.owner','ri.u11','rp.u11','completed')`,
  );
  await client.query(
    `INSERT INTO context_snapshots (id, task_run_id, principal) VALUES ('ctx.u11.owner','run.u11.owner',$1::jsonb)`,
    [JSON.stringify({ userId: 'u.owner' })],
  );
  await client.query(`UPDATE task_run SET context_snapshot_id='ctx.u11.owner' WHERE id='run.u11.owner'`);
  await client.query(
    `INSERT INTO task_run_artifact (run_id, digest, ref, retention, classification)
     VALUES ('run.u11.owner',$1,'artifact://run.u11.owner/body','standard','internal')`,
    [DIGEST],
  );
  await client.query(
    `INSERT INTO task_run (id, runtime_instance_id, role_package_id, status, result)
     VALUES ('run.u11.revoke','ri.u11','rp.u11','completed',$1::jsonb),
            ('run.u11.cancel','ri.u11','rp.u11','completed',$1::jsonb)`,
    [JSON.stringify({ leak: SENTINEL })],
  );
  await client.query(
    `INSERT INTO task_run_artifact (run_id, digest, ref, retention, classification)
     VALUES ('run.u11.revoke',$1,'artifact://run.u11.revoke/body','legal-hold','restricted')`,
    [DIGEST],
  );
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
      ('operator','task-run:*','run.task.read',NULL,'allow'),
      ('operator','task-run:*','run.task.control',NULL,'allow'),
      ('viewer','task-run:*','run.task.read',NULL,'allow'),
      ('run_operator','task-run:*','run.task.read',NULL,'deny')`,
  );
}

async function openU11Once() {
  const port = await freePort();
  const dataDir = join(HERE, `../.pgdata-test-u11-${process.pid}-${randomUUID().slice(0, 8)}`);
  const epg = await bootEmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
  const actualDir = epg.options.databaseDir;
  let client;
  let isolatedPool;
  let app;
  let closing;
  const close = () => {
    if (!closing) {
      closing = (async () => {
        await app?.close().catch(() => {});
        await isolatedPool?.end().catch(() => {});
        await client?.end().catch(() => {});
        await epg.stop().catch(() => {});
        rmSync(actualDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
      })();
    }
    return closing;
  };
  try {
    await epg.createDatabase(DB);
    client = epg.track(new Client({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB }));
    await client.connect();
    await runMigrations(client);
    await reapplyArtifactMigration(client);
    await seed(client);
    await client.end();
    client = undefined;
    isolatedPool = epg.track(new Pool({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB, max: 6 }));
    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      const raw = req.headers['x-test-auth'];
      if (typeof raw === 'string') req.auth = JSON.parse(raw);
    });
    registerTaskRunArtifactRoutes(app, isolatedPool);
    registerCandidateGovernanceRoutes(app, isolatedPool);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
    const invoke = async (method, path, options = {}) => {
      const { auth = operatorA, body, headers = {} } = options;
      const requestHeaders = { ...(auth ? { 'x-test-auth': JSON.stringify(auth) } : {}), ...headers };
      if (body !== undefined) requestHeaders['content-type'] = 'application/json';
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: requestHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    return { pool: isolatedPool, call: invoke, close, dataDir };
  } catch (error) {
    await close().catch((cleanupError) => { error.cleanupError = cleanupError; });
    throw error;
  }
}

async function openU11() {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await openU11Once();
    } catch (error) {
      lastError = error;
      if (!isAddrInUse(error) || attempt === 3) throw error;
    }
  }
  throw lastError;
}

async function withU11(t, fn) {
  const savedUrl = process.env.DATABASE_URL;
  const savedAuth = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  let ctx;
  try {
    ctx = await openU11();
  } catch (error) {
    restoreProcessEnv(savedUrl, savedAuth);
    throw error;
  }
  pool = ctx.pool;
  call = ctx.call;
  let finished = false;
  const finish = async () => {
    if (finished) return;
    finished = true;
    pool = undefined;
    call = undefined;
    try {
      await ctx.close();
    } finally {
      restoreProcessEnv(savedUrl, savedAuth);
    }
  };
  t.after(finish);
  try {
    await fn();
  } finally {
    await finish();
  }
}

before(() => {
  process.env.AUTH_DISABLED = 'false';
});

after(() => {
  restoreProcessEnv(previousDatabaseUrl, previousAuth);
});

describe('U-11 isolated postgres', { concurrency: 1 }, () => {
  test('迁移：task_run_artifact 列与 CHECK，且可重入', { timeout: 300_000 }, async (t) => {
    await withU11(t, async () => {
      const columns = (await pool.query(
        `SELECT column_name FROM information_schema.columns
      WHERE table_name='task_run_artifact' ORDER BY ordinal_position`,
      )).rows.map((row) => row.column_name);
      assert.deepEqual(columns.slice(0, 5), ['run_id', 'digest', 'ref', 'retention', 'classification']);
      await assert.rejects(
        pool.query(
          `INSERT INTO task_run_artifact (run_id, digest, ref, retention, classification)
       VALUES ('run.u11.read','not-a-digest','artifact://bad','standard','internal')`,
        ),
      );
      const grantColumns = (await pool.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name='task_run_source_grant'`,
      )).rows.map((row) => row.column_name);
      assert.ok(grantColumns.includes('run_id'));
      assert.ok(grantColumns.includes('status'));
    });
  });

  test('run.task.read：正常返回元数据，不返回 ref / result，证据级别保持 E0', { timeout: 300_000 }, async (t) => {
    await withU11(t, async () => {
      const res = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts');
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.action, 'run.task.read');
      assert.equal(res.body.sourceAuthorized, true);
      assert.equal(res.body.rawContentReturned, false);
      assert.equal(res.body.refReturned, false);
      assert.equal(res.body.resultRead, false);
      assert.equal(res.body.artifactBytesAuthorized, false);
      assert.equal(res.body.contentEvidenceLevel, 'E0');
      assert.equal(res.body.artifacts.length, 2);
      assert.deepEqual(res.body.artifacts[0], {
        runId: 'run.u11.read', digest: DIGEST, retention: 'standard', classification: 'internal',
      });
      assert.ok(res.body.filterDigest.startsWith('sha256:'));
      const packed = JSON.stringify(res.body);
      assert.equal(packed.includes(REF), false);
      assert.equal(packed.includes(SENTINEL), false);
      assert.equal(packed.includes('artifact://'), false);

      const filtered = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts?classification=confidential');
      assert.equal(filtered.status, 200, JSON.stringify(filtered.body));
      assert.equal(filtered.body.artifacts.length, 1);
      assert.equal(filtered.body.artifacts[0].classification, 'confidential');
      assert.equal(JSON.stringify(filtered.body).includes('artifact://'), false);

      const empty = await call('GET', '/api/v1/task-runs/run.u11.empty/artifacts');
      assert.equal(empty.status, 200, JSON.stringify(empty.body));
      assert.deepEqual(empty.body.artifacts, []);

      const audit = (await pool.query(
        `SELECT allowed, data_scope FROM authz_log WHERE action='run.task.read' AND resource='task-run:run.u11.read' AND allowed=true ORDER BY id DESC LIMIT 1`,
      )).rows[0];
      assert.equal(audit.allowed, true);
      assert.ok(String(audit.data_scope).includes('filterDigest'));

      const stored = (await pool.query(`SELECT result::text AS result, status FROM task_run WHERE id='run.u11.read'`)).rows[0];
      assert.equal(stored.status, 'completed');
      assert.ok(stored.result.includes(SENTINEL));
    });
  });

  test('run.task.read：异常、无权限、仅有该动作时读产物字节 403', { timeout: 300_000 }, async (t) => {
    await withU11(t, async () => {
      const missing = await call('GET', '/api/v1/task-runs/run.missing/artifacts');
      assert.equal(missing.status, 404);
      assert.equal(missing.body.error.code, 'RUN_NOT_FOUND');

      const badId = await call('GET', '/api/v1/task-runs/bad%20id/artifacts');
      assert.equal(badId.status, 400);
      assert.equal(badId.body.error.code, 'TASK_RUN_ID_INVALID');

      const badClass = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts?classification=secret');
      assert.equal(badClass.status, 400);
      assert.equal(badClass.body.error.code, 'ARTIFACT_CLASSIFICATION_INVALID');

      const anon = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts', { auth: null });
      assert.equal(anon.status, 401);

      const outsider = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts', { auth: otherTenant });
      assert.equal(outsider.status, 404);
      assert.equal(outsider.body.error.code, 'RUN_NOT_FOUND');

      const viewer = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts', { auth: viewerA });
      assert.equal(viewer.status, 403);
      assert.equal(viewer.body.error.code, 'RUN_TASK_READ_DENIED');

      const noPolicy = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts', { auth: adminA });
      assert.equal(noPolicy.status, 403);
      assert.equal(noPolicy.body.error.code, 'ACTION_DENIED');
      assert.ok(noPolicy.body.error.message.includes('NO_MATCHING_POLICY'));

      const explicit = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts', { auth: deniedA });
      assert.equal(explicit.status, 403);
      assert.equal(explicit.body.error.code, 'ACTION_DENIED');
      assert.ok(explicit.body.error.message.includes('EXPLICIT_DENY'));

      const owner = await call('GET', '/api/v1/task-runs/run.u11.owner/artifacts', { auth: ownerA });
      assert.equal(owner.status, 200, JSON.stringify(owner.body));
      assert.equal(owner.body.artifacts.length, 1);
      assert.equal(JSON.stringify(owner.body).includes('artifact://'), false);

      const bytes = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts?include=ref');
      assert.equal(bytes.status, 403);
      assert.equal(bytes.body.error.code, 'RUN_ARTIFACT_BYTES_FORBIDDEN');
      const resultView = await call('GET', '/api/v1/task-runs/run.u11.read/artifacts?view=result');
      assert.equal(resultView.status, 403);
      assert.equal(resultView.body.error.code, 'RUN_ARTIFACT_BYTES_FORBIDDEN');

      const absent = await call('GET', `/api/v1/task-runs/run.u11.read/artifacts/${DIGEST}/content`);
      assert.equal(absent.status, 404);
      assert.equal(actionEntry('run.artifact.read'), null);
      assert.equal(ROUTE_SECURITY.taskRunArtifactRead.security.action, 'run.task.read');
      assert.equal(ROUTE_SECURITY.taskRunSourceRevoke.security.action, 'run.task.control');
    });
  });

  test('来源撤权：Candidate 进入 Blocked，读取不再放行，TaskRun 状态与结果不变', { timeout: 300_000 }, async (t) => {
    await withU11(t, async () => {
      const created = await call('POST', '/api/v1/candidates', {
        body: { sourceTaskRunId: 'run.u11.revoke', candidateKind: 'skill', sourceSnapshot: { note: 'e0-fixture' } },
      });
      assert.equal(created.status, 200, JSON.stringify(created.body));
      assert.equal(created.body.sourceVerification.contentEvidenceLevel, 'E0');
      assert.equal(JSON.stringify(created.body).includes(SENTINEL), false);
      const candidateId = created.body.candidateId;

      const denied = await call('POST', '/api/v1/task-runs/run.u11.revoke/source-revocation', {
        auth: ownerA,
        body: { reason: 'owner is not an operator' },
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error.code, 'RUN_TASK_CONTROL_DENIED');

      const readerOnly = await call('POST', '/api/v1/task-runs/run.u11.revoke/source-revocation', {
        auth: adminA,
        body: { reason: 'admin has no control policy' },
      });
      assert.equal(readerOnly.status, 403);
      assert.equal(readerOnly.body.error.code, 'ACTION_DENIED');

      const beforeRow = (await pool.query(`SELECT status, result::text AS result FROM task_run WHERE id='run.u11.revoke'`)).rows[0];
      const revoked = await call('POST', '/api/v1/task-runs/run.u11.revoke/source-revocation', {
        body: { reason: 'source grant withdrawn' },
      });
      assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
      assert.equal(revoked.body.sourceStatus, 'REVOKED');
      assert.equal(revoked.body.taskRunStatusUnchanged, true);
      assert.equal(revoked.body.taskRunStatus, 'completed');
      assert.ok(revoked.body.blockedCandidateIds.includes(candidateId));

      const afterRow = (await pool.query(`SELECT status, result::text AS result FROM task_run WHERE id='run.u11.revoke'`)).rows[0];
      assert.equal(afterRow.status, beforeRow.status);
      assert.equal(afterRow.result, beforeRow.result);

      const read = await call('GET', '/api/v1/task-runs/run.u11.revoke/artifacts');
      assert.equal(read.status, 409);
      assert.equal(read.body.error.code, 'TASK_RUN_SOURCE_REVOKED');
      assert.equal(JSON.stringify(read.body).includes('artifact://'), false);
      assert.equal(JSON.stringify(read.body).includes(SENTINEL), false);

      const detail = await call('GET', `/api/v1/candidates/${encodeURIComponent(candidateId)}`);
      assert.equal(detail.status, 200, JSON.stringify(detail.body));
      assert.equal(detail.body.status, 'BLOCKED');
      assert.equal(detail.body.blockedReason, 'TASK_RUN_SOURCE_REVOKED');
      assert.equal(detail.body.gates.sourceAuthorized, false);

      const handoff = await call('POST', `/api/v1/candidates/${encodeURIComponent(candidateId)}/handoff`, {
        body: { assetId: 'asset_u11_skill' },
      });
      assert.equal(handoff.status, 409);
      assert.equal(handoff.body.error.code, 'CANDIDATE_BLOCKED');

      const again = await call('POST', '/api/v1/candidates', {
        body: { sourceTaskRunId: 'run.u11.revoke', candidateKind: 'skill', sourceSnapshot: { note: 'should-fail' } },
      });
      assert.equal(again.status, 409);
      assert.equal(again.body.error.code, 'TASK_RUN_SOURCE_REVOKED');

      const replay = await call('POST', '/api/v1/task-runs/run.u11.revoke/source-revocation', {
        body: { reason: 'source grant withdrawn' },
      });
      assert.equal(replay.status, 200, JSON.stringify(replay.body));
      assert.equal(replay.body.alreadyRevoked, true);
      assert.deepEqual(replay.body.blockedCandidateIds, []);
    });
  });

  test('来源状态撤权：cancelled 的 TaskRun 使 Candidate Blocked，且不改 result', { timeout: 300_000 }, async (t) => {
    await withU11(t, async () => {
      const created = await call('POST', '/api/v1/candidates', {
        body: { sourceTaskRunId: 'run.u11.cancel', candidateKind: 'skill', sourceSnapshot: { note: 'e0-fixture' } },
      });
      assert.equal(created.status, 200, JSON.stringify(created.body));
      assert.equal(created.body.sourceVerification.contentEvidenceLevel, 'E0');
      const beforeRow = (await pool.query(`SELECT result::text AS result FROM task_run WHERE id='run.u11.cancel'`)).rows[0];
      await pool.query(`UPDATE task_run SET status='cancelled' WHERE id='run.u11.cancel'`);
      const detail = await call('GET', `/api/v1/candidates/${encodeURIComponent(created.body.candidateId)}`);
      assert.equal(detail.status, 200, JSON.stringify(detail.body));
      assert.equal(detail.body.status, 'BLOCKED');
      assert.equal(detail.body.blockedReason, 'TASK_RUN_SOURCE_REVOKED');
      const read = await call('GET', '/api/v1/task-runs/run.u11.cancel/artifacts');
      assert.equal(read.status, 409);
      assert.equal(read.body.error.code, 'TASK_RUN_SOURCE_REVOKED');
      const afterRow = (await pool.query(`SELECT status, result::text AS result FROM task_run WHERE id='run.u11.cancel'`)).rows[0];
      assert.equal(afterRow.status, 'cancelled');
      assert.equal(afterRow.result, beforeRow.result);
    });
  });
});
