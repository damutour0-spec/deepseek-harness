// GAPA-R1-04：SEC 审批消费后才写受控发布事实。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移。E0 夹具，不是生产验收。
import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { createHash } from 'node:crypto';
import Fastify from 'fastify';

import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { consumeApprovalForAssetRelease, createApproval, isApprovalError } from '../src/sec-approvals.ts';
import { registerSecApprovals } from '../src/sec-approvals.ts';
import {
  authzRows, grantPayload, grantRef, nonceFor, startDb, user,
} from './sec-approvals-fixture.mjs';

const DIGEST = (ch) => `sha256:${ch.repeat(64)}`;
const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const approverA = user('u.approver.a', 'mkt-grant-approver');
const approverB = user('u.approver.b', 'mkt-grant-approver');
const requesterHeaders = user('u.requester', 'mkt-grant-approver');

let env;
let pool;
let app;
let releaseCount = 0;

function bind(versionId, digest, action, resource = versionId) {
  return { action, resource, assetVersionId: versionId, contentDigest: digest };
}

async function approve(approvalId, payloadHash, headers) {
  const nonce = await nonceFor(app, approvalId, headers);
  assert.equal(nonce.statusCode, 200, nonce.body);
  return app.inject({
    method: 'POST', url: `/api/v1/approvals/${approvalId}/decide`, headers,
    payload: { decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: nonce.json().nonce },
  });
}

async function makeApproved(binding, { votes = 2, tenantId = 'tenant-a', requester = 'u.requester' } = {}) {
  const payload = grantPayload({ ...binding, tenantId });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const created = await createApproval(client, {
      principalId: requester, tenantIds: [tenantId], requestId: 'r104-create', auditPool: pool,
    }, {
      kind: 'market-agent-grant', tenantId, subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload,
    });
    await client.query('COMMIT');
    const first = await approve(created.approvalId, created.payloadHash, approverA);
    assert.equal(first.statusCode, 200, first.body);
    if (votes > 1) {
      const second = await approve(created.approvalId, created.payloadHash, approverB);
      assert.equal(second.statusCode, 200, second.body);
      assert.equal(second.json().status, 'APPROVED');
    }
    return created;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function insertAsset(assetId, versionId, digest, { tenant = 'tenant-a', owner = 'u.owner-a', typeCode = null, lifecycle = 'EVALUATED' } = {}) {
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Tool',$2,$3,$4,'draft','tool',$5)`,
    [assetId, assetId, owner, tenant, typeCode],
  );
  await pool.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, lifecycle_state, asset_type_code)
     VALUES ($1,$2,'1.0.0',$3,'{"name":"r104"}','[]','{}','passed',$4,$5,$6)`,
    [versionId, assetId, digest, owner, lifecycle, typeCode],
  );
}

function transition(versionId, body, auth = ownerA) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/asset-versions/${encodeURIComponent(versionId)}/lifecycle`,
    headers: { 'x-test-auth': JSON.stringify(auth), 'content-type': 'application/json' },
    payload: body,
  });
}

async function versionRow(versionId) {
  return (await pool.query(
    `SELECT av.lifecycle_state, av.approval_id, av.status AS version_status, ad.status AS definition_status, ad.current_version
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
    [versionId],
  )).rows[0];
}

async function eventCount(versionId, toState) {
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND ($2::text IS NULL OR to_state=$2)',
    [versionId, toState],
  );
  return rows[0].n;
}

async function approvalFact(id) {
  return (await pool.query('SELECT status, consumed_at FROM approvals WHERE id=$1', [id])).rows[0];
}

async function consumedOutbox(id) {
  return (await pool.query(
    "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.consumed.v1'",
    [id],
  )).rows[0].n;
}

async function allowConsumed(id) {
  return (await authzRows(pool, `approval:${id}`)).filter((item) => item.allowed && item.scope.reason === 'APPROVAL_CONSUMED').length;
}

function publishRoute(assetId, body, auth = ownerA) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/assets/${encodeURIComponent(assetId)}/versions/1.0.0/publish`,
    headers: { 'x-test-auth': JSON.stringify(auth), 'content-type': 'application/json' },
    payload: body,
  });
}

async function seedPassedRun(versionId, digest) {
  await pool.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, created_by, finished_at)
     VALUES ($1,'tenant-a',$2,$3,'ds.r104','gate.r104','passed','u.owner-a',now())`,
    [`aer.${createHash('sha256').update(versionId).digest('hex').slice(0, 12)}`, versionId, digest],
  );
}

async function assertUnconsumed(approvalId, versionId, toState, expectedEvents) {
  const fact = await approvalFact(approvalId);
  assert.equal(fact.status, 'APPROVED', approvalId);
  assert.equal(fact.consumed_at, null);
  assert.equal(await consumedOutbox(approvalId), 0);
  assert.equal(await allowConsumed(approvalId), 0);
  assert.equal(await eventCount(versionId, toState), expectedEvents);
}

describe('r104', { concurrency: 1 }, () => {
before(async () => {
  process.env.AUTH_DISABLED = 'false';
  env = await startDb('r104');
  pool = env.pool;
  await pool.query(
    `INSERT INTO asset_type (code, display_name, schema_version, content_model, manifest_type, delivery_channels, lifecycle_policy, limits, status)
     VALUES ('r104','R104','eaagp.r104/v1','bounded_json',NULL,'[]'::jsonb,'{"requiresApproval":true}'::jsonb,'{}'::jsonb,'active')`,
  );
  await pool.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
      ('operator','asset-version:*','ast.version.evaluate',NULL,'allow'),
      ('operator','asset-version:*','ast.version.approve',NULL,'allow'),
      ('operator','asset-version:*','ast.version.publish',NULL,'allow')`,
  );
  releaseCount = (await pool.query('SELECT count(*)::int AS n FROM package_release')).rows[0].n;
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') { req.auth = JSON.parse(raw); return; }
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
  await app?.close();
  await env?.stop();
  delete process.env.AUTH_DISABLED;
});

test('v66 消费目标列可空且可重放', async () => {
  const cols = (await pool.query(
    `SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_name='approvals' AND column_name LIKE 'consumed_%' ORDER BY column_name`,
  )).rows;
  const names = cols.map((row) => row.column_name);
  for (const name of ['consumed_action', 'consumed_approver_id', 'consumed_asset_version_id', 'consumed_at', 'consumed_digest', 'consumed_resource']) {
    assert.ok(names.includes(name), name);
  }
  assert.ok(cols.every((row) => row.is_nullable === 'YES'));
  const { migrations } = await import('../db/migrations.mjs');
  assert.ok(migrations.includes('migration-v66-sec-approval-consumption.sql'));
  const client = env.connect();
  await client.connect();
  try {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const sql = readFileSync(fileURLToPath(new URL('../db/migration-v66-sec-approval-consumption.sql', import.meta.url)), 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  } finally {
    await client.end();
  }
});

test('非空假 approvalId 被拒绝，版本与发布事实都不变', async () => {
  const digest = DIGEST('1');
  const versionId = 'asset.r104.fake@1.0.0';
  await insertAsset('asset.r104.fake', versionId, digest);
  const before = await versionRow(versionId);
  const res = await transition(versionId, { to: 'APPROVED', approvalId: 'apr.not.a.real.approval' });
  assert.equal(res.statusCode, 404, res.body);
  assert.equal(res.json().error.code, 'APPROVAL_NOT_FOUND');
  assert.equal(res.json().error.decisionId, undefined, 'hidden 404 must not project a decision id');
  const after = await versionRow(versionId);
  assert.deepEqual(after, before);
  assert.equal(await eventCount(versionId, 'APPROVED'), 0);
  const assetDeny = (await pool.query(
    "SELECT decision_id FROM asset_audit_event WHERE resource_id=$1 AND outcome='DENY' AND safe_reason_code='APPROVAL_NOT_FOUND'",
    [versionId],
  )).rows[0];
  assert.ok(assetDeny, 'denial audit must be written server-side');
  assert.match(assetDeny.decision_id, /^dec_/);
  const deny = (await authzRows(pool, 'approval:apr.not.a.real.approval')).find((row) => row.allowed === false);
  assert.ok(deny);
  assert.equal(deny.scope.dataScope.decisionId, assetDeny.decision_id);
});

test('匹配的四眼审批可以消费一次，审批通过不等于 Release 已存在', async () => {
  const digest = DIGEST('2');
  const versionId = 'asset.r104.ok@1.0.0';
  await insertAsset('asset.r104.ok', versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const res = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId, approverId: 'u.approver.a' });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().state, 'APPROVED');
  assert.equal(res.json().idempotentReplay, false);
  assert.equal(res.json().approvalId, created.approvalId);
  const row = (await pool.query(
    'SELECT status, consumed_asset_version_id, consumed_digest, consumed_action, consumed_resource, action_execution_id FROM approvals WHERE id=$1',
    [created.approvalId],
  )).rows[0];
  assert.equal(row.status, 'CONSUMED');
  assert.equal(row.consumed_asset_version_id, versionId);
  assert.equal(row.consumed_digest, digest);
  assert.equal(row.consumed_action, 'ast.version.approve');
  assert.equal(row.consumed_resource, versionId);
  assert.equal(row.action_execution_id, null);
  const version = await versionRow(versionId);
  assert.equal(version.lifecycle_state, 'APPROVED');
  assert.equal(version.approval_id, created.approvalId);
  assert.equal(version.definition_status, 'draft', 'APPROVED must not publish the definition');
  assert.equal(version.current_version, null);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM package_release')).rows[0].n, releaseCount);
  assert.equal(await eventCount(versionId, 'APPROVED'), 1);
  const allow = (await authzRows(pool, `approval:${created.approvalId}`)).filter((item) => item.allowed && item.scope.reason === 'APPROVAL_CONSUMED');
  assert.equal(allow.length, 1);
  const assetAllow = (await pool.query(
    "SELECT decision_id FROM asset_audit_event WHERE resource_id=$1 AND action='ast.version.approve' AND outcome='SUCCEEDED'",
    [versionId],
  )).rows[0];
  assert.equal(assetAllow.decision_id, allow[0].scope.dataScope.decisionId);
  const outbox = (await pool.query(
    "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.consumed.v1'",
    [created.approvalId],
  )).rows[0].n;
  assert.equal(outbox, 1);

  const replay = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().idempotentReplay, true);
  assert.equal(await eventCount(versionId, 'APPROVED'), 1);
  assert.equal((await authzRows(pool, `approval:${created.approvalId}`)).filter((item) => item.allowed && item.scope.reason === 'APPROVAL_CONSUMED').length, 1);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const again = await consumeApprovalForAssetRelease(client, {
      principalId: 'u.owner-a', tenantIds: ['tenant-a'], requestId: 'r104-replay', auditPool: pool,
    }, {
      approvalId: created.approvalId, tenantId: 'tenant-a', action: 'ast.version.approve',
      resource: versionId, assetVersionId: versionId, digest, approverId: 'u.approver.b',
    });
    await client.query('COMMIT');
    assert.equal(again.idempotentReplay, true);
    assert.equal(again.digest, digest);
  } finally {
    client.release();
  }
  assert.equal((await pool.query(
    "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.consumed.v1'",
    [created.approvalId],
  )).rows[0].n, 1);
});

test('同一审批不能再消费到另一个版本', async () => {
  const digest = DIGEST('3');
  const firstId = 'asset.r104.conflict.a@1.0.0';
  const secondId = 'asset.r104.conflict.b@1.0.0';
  await insertAsset('asset.r104.conflict.a', firstId, digest);
  await insertAsset('asset.r104.conflict.b', secondId, DIGEST('4'));
  const created = await makeApproved(bind(firstId, digest, 'ast.version.approve'));
  const ok = await transition(firstId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(ok.statusCode, 200, ok.body);
  const conflict = await transition(secondId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json().error.code, 'APPROVAL_ALREADY_CONSUMED');
  assert.equal((await versionRow(secondId)).lifecycle_state, 'EVALUATED');
  assert.equal(await eventCount(secondId, 'APPROVED'), 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM approvals WHERE id=$1 AND status=\'CONSUMED\'', [created.approvalId])).rows[0].n, 1);
});

test('Digest、版本、动作、资源不符都拒绝且没有发布副作用', async () => {
  const digest = DIGEST('5');
  const versionId = 'asset.r104.mismatch@1.0.0';
  await insertAsset('asset.r104.mismatch', versionId, digest);
  const cases = [
    ['APPROVAL_DIGEST_MISMATCH', bind(versionId, DIGEST('6'), 'ast.version.approve')],
    ['APPROVAL_VERSION_MISMATCH', bind('asset.r104.other@1.0.0', digest, 'ast.version.approve', versionId)],
    ['APPROVAL_ACTION_MISMATCH', bind(versionId, digest, 'ast.version.freeze')],
    ['APPROVAL_RESOURCE_MISMATCH', bind(versionId, digest, 'ast.version.approve', 'asset.r104.other-resource')],
  ];
  for (const [code, binding] of cases) {
    const created = await makeApproved(binding);
    const res = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
    assert.equal(res.statusCode, 409, `${code} ${res.body}`);
    assert.equal(res.json().error.code, code);
    assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [created.approvalId])).rows[0].status, 'APPROVED');
  }
  assert.equal((await versionRow(versionId)).lifecycle_state, 'EVALUATED');
  assert.equal(await eventCount(versionId, 'APPROVED'), 0);
  assert.equal((await versionRow(versionId)).definition_status, 'draft');
});

test('租户不符拒绝', async () => {
  const digest = DIGEST('7');
  const versionId = 'asset.r104.tenant@1.0.0';
  await insertAsset('asset.r104.tenant', versionId, digest, { tenant: 'tenant-b', owner: 'u.owner-b' });
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const caller = { userId: 'u.owner-b', roles: ['operator'], tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-b' };
  const res = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId }, caller);
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error.code, 'APPROVAL_TENANT_MISMATCH');
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [created.approvalId])).rows[0].status, 'APPROVED');
  assert.equal((await versionRow(versionId)).lifecycle_state, 'EVALUATED');
});

test('过期与撤销都不能消费', async () => {
  const digest = DIGEST('8');
  const expiredVersion = 'asset.r104.expired@1.0.0';
  const revokedVersion = 'asset.r104.revoked@1.0.0';
  await insertAsset('asset.r104.expired', expiredVersion, digest);
  await insertAsset('asset.r104.revoked', revokedVersion, digest);
  const expired = await makeApproved(bind(expiredVersion, digest, 'ast.version.approve'));
  const revoked = await makeApproved(bind(revokedVersion, digest, 'ast.version.approve'));
  await pool.query("UPDATE approvals SET expires_at = now() - interval '1 hour' WHERE id=$1", [expired.approvalId]);
  await pool.query("UPDATE approvals SET status='REVOKED' WHERE id=$1", [revoked.approvalId]);
  const expiredRes = await transition(expiredVersion, { to: 'APPROVED', approvalId: expired.approvalId });
  assert.equal(expiredRes.statusCode, 409, expiredRes.body);
  assert.equal(expiredRes.json().error.code, 'APPROVAL_EXPIRED');
  const revokedRes = await transition(revokedVersion, { to: 'APPROVED', approvalId: revoked.approvalId });
  assert.equal(revokedRes.statusCode, 409, revokedRes.body);
  assert.equal(revokedRes.json().error.code, 'APPROVAL_REVOKED');
  assert.equal((await versionRow(expiredVersion)).lifecycle_state, 'EVALUATED');
  assert.equal((await versionRow(revokedVersion)).lifecycle_state, 'EVALUATED');
  assert.equal((await versionRow(expiredVersion)).definition_status, 'draft');
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [expired.approvalId])).rows[0].status, 'APPROVED');
});

test('未满足四眼或申请人自批时拒绝，沿用既有 SEC 能力', async () => {
  const digest = DIGEST('9');
  const shortVersion = 'asset.r104.foureye@1.0.0';
  const selfVersion = 'asset.r104.self@1.0.0';
  await insertAsset('asset.r104.foureye', shortVersion, digest);
  await insertAsset('asset.r104.self', selfVersion, digest);
  const short = await makeApproved(bind(shortVersion, digest, 'ast.version.approve'), { votes: 1 });
  await pool.query("UPDATE approvals SET status='APPROVED', decided_at=now() WHERE id=$1", [short.approvalId]);
  const shortRes = await transition(shortVersion, { to: 'APPROVED', approvalId: short.approvalId });
  assert.equal(shortRes.statusCode, 409, shortRes.body);
  assert.equal(shortRes.json().error.code, 'APPROVAL_SECOND_APPROVER_REQUIRED');
  assert.equal((await versionRow(shortVersion)).lifecycle_state, 'EVALUATED');
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [short.approvalId])).rows[0].status, 'APPROVED');

  const pending = await (async () => {
    const payload = grantPayload(bind(selfVersion, digest, 'ast.version.approve'));
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created = await createApproval(client, {
        principalId: 'u.requester', tenantIds: ['tenant-a'], requestId: 'r104-sod', auditPool: pool,
      }, {
        kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload,
      });
      await client.query('COMMIT');
      return created;
    } finally { client.release(); }
  })();
  const sod = await app.inject({
    method: 'POST', url: `/api/v1/approvals/${pending.approvalId}/decision-nonce`, headers: requesterHeaders,
  });
  assert.equal(sod.statusCode, 403, sod.body);
  assert.equal(sod.json().error.code, 'APPROVAL_SOD_VIOLATION');
  const self = await makeApproved(bind(selfVersion, digest, 'ast.version.approve'));
  await pool.query('UPDATE approvals SET requester_principal_id=$2 WHERE id=$1', [self.approvalId, 'u.approver.a']);
  const consumed = await transition(selfVersion, { to: 'APPROVED', approvalId: self.approvalId });
  assert.equal(consumed.statusCode, 403, consumed.body);
  assert.equal(consumed.json().error.code, 'APPROVAL_SOD_VIOLATION');
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [self.approvalId])).rows[0].status, 'APPROVED');
  assert.equal((await versionRow(selfVersion)).lifecycle_state, 'EVALUATED');
});

test('不同 Digest 的并发消费只有一个成功', async () => {
  const digest = DIGEST('a');
  const versionId = 'asset.r104.race@1.0.0';
  await insertAsset('asset.r104.race', versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const ctx = { principalId: 'u.owner-a', tenantIds: ['tenant-a'], requestId: 'r104-race', auditPool: pool };
  const matching = {
    approvalId: created.approvalId, tenantId: 'tenant-a', action: 'ast.version.approve',
    resource: versionId, assetVersionId: versionId, digest,
  };
  const other = { ...matching, digest: DIGEST('b'), assetVersionId: versionId };
  const c1 = await pool.connect();
  const c2 = await pool.connect();
  let winner = false;
  try {
    await c1.query('BEGIN');
    const first = await consumeApprovalForAssetRelease(c1, ctx, matching);
    assert.equal(first.idempotentReplay, false);
    const loser = (async () => {
      await c2.query('BEGIN');
      try {
        await consumeApprovalForAssetRelease(c2, ctx, other);
        await c2.query('COMMIT');
      } catch (error) {
        await c2.query('ROLLBACK').catch(() => {});
        throw error;
      }
    })();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await c1.query('COMMIT');
    winner = true;
    await assert.rejects(loser, (error) => isApprovalError(error) && error.code === 'APPROVAL_ALREADY_CONSUMED');
  } finally {
    if (!winner) await c1.query('ROLLBACK').catch(() => {});
    c1.release();
    c2.release();
  }
  const rows = (await pool.query(
    'SELECT status, consumed_digest FROM approvals WHERE id=$1',
    [created.approvalId],
  )).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'CONSUMED');
  assert.equal(rows[0].consumed_digest, digest);
  assert.equal((await versionRow(versionId)).lifecycle_state, 'EVALUATED', 'direct consumption must not write the release projection');
});

test('类型要求审批时，发布只在消费成功后写既有投影', async () => {
  const digest = DIGEST('c');
  const versionId = 'asset.r104.pub@1.0.0';
  await insertAsset('asset.r104.pub', versionId, digest, { typeCode: 'r104' });
  const created = await makeApproved(bind(versionId, digest, 'ast.version.publish'));
  const denied = await transition(versionId, { to: 'PUBLISHED', approvalId: 'apr.missing.for.publish' });
  assert.equal(denied.statusCode, 404, denied.body);
  assert.equal((await versionRow(versionId)).definition_status, 'draft');
  assert.equal((await versionRow(versionId)).current_version, null);
  const published = await transition(versionId, { to: 'PUBLISHED', approvalId: created.approvalId });
  assert.equal(published.statusCode, 200, published.body);
  assert.equal(published.json().state, 'PUBLISHED');
  const version = await versionRow(versionId);
  assert.equal(version.lifecycle_state, 'PUBLISHED');
  assert.equal(version.definition_status, 'active');
  assert.equal(version.current_version, '1.0.0');
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [created.approvalId])).rows[0].status, 'CONSUMED');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM package_release')).rows[0].n, releaseCount);
  const replay = await transition(versionId, { to: 'PUBLISHED', approvalId: created.approvalId });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().idempotentReplay, true);
  assert.equal(await eventCount(versionId, 'PUBLISHED'), 1);
});

test('既有发布路由在类型要求审批时同样先消费', async () => {
  const digest = DIGEST('d');
  const assetId = 'asset.r104.route';
  const versionId = `${assetId}@1.0.0`;
  await insertAsset(assetId, versionId, digest, { typeCode: 'r104' });
  await pool.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, created_by, finished_at)
     VALUES ($1,'tenant-a',$2,$3,'ds.r104','gate.r104','passed','u.owner-a',now())`,
    [`aer.${createHash('sha256').update(versionId).digest('hex').slice(0, 12)}`, versionId, digest],
  );
  const missing = await app.inject({
    method: 'POST', url: `/api/v1/assets/${encodeURIComponent(assetId)}/versions/1.0.0/publish`,
    headers: { 'x-test-auth': JSON.stringify(ownerA), 'content-type': 'application/json' },
    payload: { approvalId: 'apr.route.missing' },
  });
  assert.equal(missing.statusCode, 404, missing.body);
  assert.equal((await versionRow(versionId)).definition_status, 'draft');
  assert.equal(await eventCount(versionId, 'PUBLISHED'), 0);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.publish'));
  const ok = await app.inject({
    method: 'POST', url: `/api/v1/assets/${encodeURIComponent(assetId)}/versions/1.0.0/publish`,
    headers: { 'x-test-auth': JSON.stringify(ownerA), 'content-type': 'application/json' },
    payload: { approvalId: created.approvalId },
  });
  assert.equal(ok.statusCode, 200, ok.body);
  const version = await versionRow(versionId);
  assert.equal(version.definition_status, 'active');
  assert.equal(version.current_version, '1.0.0');
  assert.equal(version.lifecycle_state, 'PUBLISHED');
  assert.equal((await pool.query('SELECT status, consumed_digest FROM approvals WHERE id=$1', [created.approvalId])).rows[0].status, 'CONSUMED');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM package_release')).rows[0].n, releaseCount);
});

test('已 APPROVED 再带假审批或第二张合法审批都失败，且不消费新审批', async () => {
  const digest = DIGEST('e');
  const versionId = 'asset.r104.replay.approved@1.0.0';
  await insertAsset('asset.r104.replay.approved', versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const ok = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(ok.statusCode, 200, ok.body);
  const outsider = { userId: 'u.outsider', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
  const denied = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId }, outsider);
  assert.equal(denied.statusCode, 404, denied.body);
  assert.equal(denied.json().error.code, 'ASSET_NOT_FOUND');
  assert.equal(denied.json().idempotentReplay, undefined);

  const fake = await transition(versionId, { to: 'APPROVED', approvalId: 'apr.replay.approved.fake' });
  assert.equal(fake.statusCode, 404, fake.body);
  assert.equal(fake.json().error.code, 'APPROVAL_NOT_FOUND');
  assert.equal(await consumedOutbox('apr.replay.approved.fake'), 0);
  assert.equal(await eventCount(versionId, 'APPROVED'), 1);
  assert.equal((await versionRow(versionId)).lifecycle_state, 'APPROVED');
  assert.equal((await versionRow(versionId)).definition_status, 'draft');
  assert.equal((await versionRow(versionId)).approval_id, created.approvalId);

  const second = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const again = await transition(versionId, { to: 'APPROVED', approvalId: second.approvalId });
  assert.equal(again.statusCode, 409, again.body);
  assert.equal(again.json().error.code, 'ASSET_LIFECYCLE_REPLAY_MISMATCH');
  await assertUnconsumed(second.approvalId, versionId, 'APPROVED', 1);
  assert.equal((await versionRow(versionId)).current_version, null);
  assert.equal(await consumedOutbox(created.approvalId), 1);
});

test('同键同载荷回放返回第一次结果，原始审批后来过期也不再消费', async () => {
  const digest = DIGEST('f');
  const versionId = 'asset.r104.samekey@1.0.0';
  await insertAsset('asset.r104.samekey', versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const ok = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(ok.statusCode, 200, ok.body);
  const key = (await pool.query(
    'SELECT idempotency_key FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state=$2',
    [versionId, 'APPROVED'],
  )).rows[0].idempotency_key;
  const replay = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId, idempotencyKey: key });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().idempotentReplay, true);
  await pool.query("UPDATE approvals SET expires_at = now() - interval '1 hour' WHERE id=$1", [created.approvalId]);
  const expired = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId, idempotencyKey: key });
  assert.equal(expired.statusCode, 200, expired.body);
  assert.equal(expired.json().idempotentReplay, true);
  assert.equal(await eventCount(versionId, 'APPROVED'), 1);
  assert.equal(await consumedOutbox(created.approvalId), 1);
  assert.equal(await allowConsumed(created.approvalId), 1);
  assert.equal((await approvalFact(created.approvalId)).status, 'CONSUMED');
});

test('同键异载荷保持冲突，第二张审批不被消费', async () => {
  const digest = DIGEST('g');
  const versionId = 'asset.r104.diffpayload@1.0.0';
  await insertAsset('asset.r104.diffpayload', versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const ok = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(ok.statusCode, 200, ok.body);
  const key = (await pool.query(
    'SELECT idempotency_key FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state=$2',
    [versionId, 'APPROVED'],
  )).rows[0].idempotency_key;
  const second = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const conflict = await transition(versionId, { to: 'APPROVED', approvalId: second.approvalId, idempotencyKey: key });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json().error.code, 'ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT');
  await assertUnconsumed(second.approvalId, versionId, 'APPROVED', 1);
  assert.equal((await versionRow(versionId)).approval_id, created.approvalId);
  assert.equal(await consumedOutbox(created.approvalId), 1);
});

test('同一原始审批换一把显式幂等键时冲突，不写第二个事件', async () => {
  const digest = DIGEST('h');
  const versionId = 'asset.r104.otherkey@1.0.0';
  await insertAsset('asset.r104.otherkey', versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const ok = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(ok.statusCode, 200, ok.body);
  const other = await transition(versionId, {
    to: 'APPROVED', approvalId: created.approvalId, idempotencyKey: `asset-lifecycle:${versionId}:other`,
  });
  assert.equal(other.statusCode, 409, other.body);
  assert.equal(other.json().error.code, 'ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT');
  assert.equal(await eventCount(versionId, 'APPROVED'), 1);
  assert.equal(await consumedOutbox(created.approvalId), 1);
  assert.equal((await approvalFact(created.approvalId)).status, 'CONSUMED');
  assert.equal((await versionRow(versionId)).lifecycle_state, 'APPROVED');
});

test('已 PUBLISHED 再带假审批或第二张合法审批都失败，且不消费新审批', async () => {
  const digest = DIGEST('i');
  const versionId = 'asset.r104.replay.published@1.0.0';
  await insertAsset('asset.r104.replay.published', versionId, digest, { typeCode: 'r104' });
  const created = await makeApproved(bind(versionId, digest, 'ast.version.publish'));
  const ok = await transition(versionId, { to: 'PUBLISHED', approvalId: created.approvalId });
  assert.equal(ok.statusCode, 200, ok.body);
  const fake = await transition(versionId, { to: 'PUBLISHED', approvalId: 'apr.replay.published.fake' });
  assert.equal(fake.statusCode, 404, fake.body);
  assert.equal(fake.json().error.code, 'APPROVAL_NOT_FOUND');
  assert.equal(await consumedOutbox('apr.replay.published.fake'), 0);
  const second = await makeApproved(bind(versionId, digest, 'ast.version.publish'));
  const again = await transition(versionId, { to: 'PUBLISHED', approvalId: second.approvalId });
  assert.equal(again.statusCode, 409, again.body);
  assert.equal(again.json().error.code, 'ASSET_LIFECYCLE_REPLAY_MISMATCH');
  await assertUnconsumed(second.approvalId, versionId, 'PUBLISHED', 1);
  const version = await versionRow(versionId);
  assert.equal(version.lifecycle_state, 'PUBLISHED');
  assert.equal(version.definition_status, 'active');
  assert.equal(version.current_version, '1.0.0');
  assert.equal(await consumedOutbox(created.approvalId), 1);
});

test('发布路由对已发布版本重放同一事实，假审批和第二张审批都不消费', async () => {
  const digest = DIGEST('j');
  const assetId = 'asset.r104.route.replay';
  const versionId = `${assetId}@1.0.0`;
  await insertAsset(assetId, versionId, digest, { typeCode: 'r104' });
  await seedPassedRun(versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.publish'));
  const ok = await publishRoute(assetId, { approvalId: created.approvalId });
  assert.equal(ok.statusCode, 200, ok.body);
  const outsider = { userId: 'u.outsider', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
  const denied = await publishRoute(assetId, { approvalId: created.approvalId }, outsider);
  assert.equal(denied.statusCode, 404, denied.body);
  assert.notEqual(denied.json().idempotentReplay, true);
  const fake = await publishRoute(assetId, { approvalId: 'apr.route.replay.fake' });
  assert.equal(fake.statusCode, 404, fake.body);
  assert.equal(fake.json().error.code, 'APPROVAL_NOT_FOUND');
  assert.equal(await consumedOutbox('apr.route.replay.fake'), 0);
  const second = await makeApproved(bind(versionId, digest, 'ast.version.publish'));
  const again = await publishRoute(assetId, { approvalId: second.approvalId });
  assert.equal(again.statusCode, 409, again.body);
  assert.equal(again.json().error.code, 'ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT');
  await assertUnconsumed(second.approvalId, versionId, 'PUBLISHED', 1);
  const replay = await publishRoute(assetId, { approvalId: created.approvalId });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().idempotentReplay, true);
  assert.equal(await eventCount(versionId, 'PUBLISHED'), 1);
  assert.equal(await consumedOutbox(created.approvalId), 1);
  assert.equal((await approvalFact(created.approvalId)).status, 'CONSUMED');
  const version = await versionRow(versionId);
  assert.equal(version.definition_status, 'active');
  assert.equal(version.current_version, '1.0.0');
});

test('生命周期写成的发布事实不能用发布路由的另一把键再记一次', async () => {
  const digest = DIGEST('k');
  const assetId = 'asset.r104.cross.route';
  const versionId = `${assetId}@1.0.0`;
  await insertAsset(assetId, versionId, digest, { typeCode: 'r104' });
  await seedPassedRun(versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.publish'));
  const published = await transition(versionId, { to: 'PUBLISHED', approvalId: created.approvalId });
  assert.equal(published.statusCode, 200, published.body);
  const route = await publishRoute(assetId, { approvalId: created.approvalId });
  assert.equal(route.statusCode, 409, route.body);
  assert.equal(route.json().error.code, 'ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT');
  assert.equal(await eventCount(versionId, 'PUBLISHED'), 1);
  assert.equal(await consumedOutbox(created.approvalId), 1);
  assert.equal((await approvalFact(created.approvalId)).status, 'CONSUMED');
  assert.equal((await versionRow(versionId)).current_version, '1.0.0');
});

test('消费成功后生命周期写入冲突会整笔回滚，不把 CONSUMED 改回 APPROVED', async () => {
  const digest = DIGEST('m');
  const assetId = 'asset.r104.rollback';
  const versionId = `${assetId}@1.0.0`;
  await insertAsset(assetId, versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const key = `asset-lifecycle:${versionId}:EVALUATED->APPROVED`;
  await pool.query(
    `INSERT INTO asset_lifecycle_event
       (event_id, idempotency_key, tenant_id, asset_id, asset_version_id, event_type, to_state, actor_type, actor)
     VALUES ($1,$2,'tenant-a',$3,$4,'ASSET_VERSION_FROZEN','FROZEN','human','u.owner-a')`,
    ['ale.r104.rollback', key, assetId, versionId],
  );
  const res = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error.code, 'ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT');
  await assertUnconsumed(created.approvalId, versionId, 'APPROVED', 0);
  const version = await versionRow(versionId);
  assert.equal(version.lifecycle_state, 'EVALUATED');
  assert.equal(version.definition_status, 'draft');
  assert.equal(version.approval_id, null);
  assert.equal(version.current_version, null);
});

test('APPROVER_MISMATCH 直接拒绝，审批保持 APPROVED', async () => {
  const digest = DIGEST('n');
  const versionId = 'asset.r104.approver@1.0.0';
  await insertAsset('asset.r104.approver', versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const res = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId, approverId: 'u.not.an.approver' });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error.code, 'APPROVAL_APPROVER_MISMATCH');
  await assertUnconsumed(created.approvalId, versionId, 'APPROVED', 0);
  assert.equal((await versionRow(versionId)).lifecycle_state, 'EVALUATED');
  assert.equal((await versionRow(versionId)).definition_status, 'draft');
});

test('APPROVAL_PAYLOAD_MISMATCH 直接拒绝，审批保持 APPROVED', async () => {
  const digest = DIGEST('p');
  const versionId = 'asset.r104.payload@1.0.0';
  await insertAsset('asset.r104.payload', versionId, digest);
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  await pool.query(`UPDATE approvals SET payload = payload || '{"tamper":true}'::jsonb WHERE id=$1`, [created.approvalId]);
  const res = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error.code, 'APPROVAL_PAYLOAD_MISMATCH');
  await assertUnconsumed(created.approvalId, versionId, 'APPROVED', 0);
  assert.equal((await versionRow(versionId)).lifecycle_state, 'EVALUATED');
  assert.equal((await versionRow(versionId)).approval_id, null);
});

test('APPROVAL_TARGET_UNBOUND 直接拒绝，审批保持 APPROVED', async () => {
  const digest = DIGEST('q');
  const versionId = 'asset.r104.unbound@1.0.0';
  await insertAsset('asset.r104.unbound', versionId, digest);
  const created = await makeApproved({});
  const res = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error.code, 'APPROVAL_TARGET_UNBOUND');
  await assertUnconsumed(created.approvalId, versionId, 'APPROVED', 0);
  assert.equal((await versionRow(versionId)).lifecycle_state, 'EVALUATED');
  assert.equal((await versionRow(versionId)).definition_status, 'draft');
});

test('原始事件没有审批绑定时不能当作合法重放', async () => {
  const digest = DIGEST('r');
  const assetId = 'asset.r104.unproven';
  const versionId = `${assetId}@1.0.0`;
  await insertAsset(assetId, versionId, digest, { lifecycle: 'APPROVED' });
  await pool.query(
    `INSERT INTO asset_lifecycle_event
       (event_id, idempotency_key, tenant_id, asset_id, asset_version_id, event_type, to_state, actor_type, actor, content_digest)
     VALUES ($1,$2,'tenant-a',$3,$4,'ASSET_VERSION_APPROVED','APPROVED','human','u.owner-a',$5)`,
    ['ale.r104.unproven', `asset-lifecycle:${versionId}:unproven`, assetId, versionId, digest],
  );
  const created = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const res = await transition(versionId, { to: 'APPROVED', approvalId: created.approvalId });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error.code, 'ASSET_LIFECYCLE_REPLAY_MISMATCH');
  await assertUnconsumed(created.approvalId, versionId, 'APPROVED', 1);
  const version = await versionRow(versionId);
  assert.equal(version.lifecycle_state, 'APPROVED');
  assert.equal(version.approval_id, null);
  assert.equal(version.definition_status, 'draft');
  assert.equal(version.current_version, null);
});

test('退回 EVALUATED 后默认键再次批准写入当前轮次，旧审批不能回放', async () => {
  const digest = DIGEST('s');
  const versionId = 'asset.r104.cycle@1.0.0';
  await insertAsset('asset.r104.cycle', versionId, digest);
  const first = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const approved = await transition(versionId, { to: 'APPROVED', approvalId: first.approvalId });
  assert.equal(approved.statusCode, 200, approved.body);
  assert.equal(approved.json().idempotentReplay, false);
  const firstReplay = await transition(versionId, { to: 'APPROVED', approvalId: first.approvalId });
  assert.equal(firstReplay.statusCode, 200, firstReplay.body);
  assert.equal(firstReplay.json().idempotentReplay, true);
  assert.equal(await eventCount(versionId, 'APPROVED'), 1);
  const back = await transition(versionId, { to: 'EVALUATED' });
  assert.equal(back.statusCode, 200, back.body);
  assert.equal((await versionRow(versionId)).lifecycle_state, 'EVALUATED');
  const second = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const again = await transition(versionId, { to: 'APPROVED', approvalId: second.approvalId });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.json().idempotentReplay, false);
  assert.equal(await eventCount(versionId, 'APPROVED'), 2);
  assert.equal((await versionRow(versionId)).approval_id, second.approvalId);
  assert.equal((await versionRow(versionId)).lifecycle_state, 'APPROVED');
  assert.equal((await approvalFact(second.approvalId)).status, 'CONSUMED');
  assert.equal(await consumedOutbox(second.approvalId), 1);
  assert.equal(await consumedOutbox(first.approvalId), 1);
  const replaySecond = await transition(versionId, { to: 'APPROVED', approvalId: second.approvalId });
  assert.equal(replaySecond.statusCode, 200, replaySecond.body);
  assert.equal(replaySecond.json().idempotentReplay, true);
  assert.equal(await eventCount(versionId, 'APPROVED'), 2);
  assert.equal(await consumedOutbox(second.approvalId), 1);
  const replayFirst = await transition(versionId, { to: 'APPROVED', approvalId: first.approvalId });
  assert.equal(replayFirst.statusCode, 409, replayFirst.body);
  assert.equal(replayFirst.json().error.code, 'ASSET_LIFECYCLE_REPLAY_MISMATCH');
  assert.equal(await eventCount(versionId, 'APPROVED'), 2);
  assert.equal((await versionRow(versionId)).approval_id, second.approvalId);
  assert.equal(await consumedOutbox(first.approvalId), 1);
  assert.equal((await approvalFact(first.approvalId)).status, 'CONSUMED');
});

test('显式新键再次批准后，当前审批可回放，旧审批被拒绝', async () => {
  const digest = DIGEST('t');
  const versionId = 'asset.r104.cycle.key@1.0.0';
  await insertAsset('asset.r104.cycle.key', versionId, digest);
  const first = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const approved = await transition(versionId, { to: 'APPROVED', approvalId: first.approvalId });
  assert.equal(approved.statusCode, 200, approved.body);
  const back = await transition(versionId, { to: 'EVALUATED' });
  assert.equal(back.statusCode, 200, back.body);
  const second = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const key = `asset-lifecycle:${versionId}:cycle-2`;
  const again = await transition(versionId, { to: 'APPROVED', approvalId: second.approvalId, idempotencyKey: key });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.json().idempotentReplay, false);
  assert.equal(await eventCount(versionId, 'APPROVED'), 2);
  assert.equal((await versionRow(versionId)).approval_id, second.approvalId);
  assert.equal(await consumedOutbox(second.approvalId), 1);
  const withKey = await transition(versionId, { to: 'APPROVED', approvalId: second.approvalId, idempotencyKey: key });
  assert.equal(withKey.statusCode, 200, withKey.body);
  assert.equal(withKey.json().idempotentReplay, true);
  const withoutKey = await transition(versionId, { to: 'APPROVED', approvalId: second.approvalId });
  assert.equal(withoutKey.statusCode, 200, withoutKey.body);
  assert.equal(withoutKey.json().idempotentReplay, true);
  assert.equal(await consumedOutbox(second.approvalId), 1);
  assert.equal(await eventCount(versionId, 'APPROVED'), 2);
  const old = await transition(versionId, { to: 'APPROVED', approvalId: first.approvalId });
  assert.equal(old.statusCode, 409, old.body);
  assert.equal(old.json().error.code, 'ASSET_LIFECYCLE_REPLAY_MISMATCH');
  assert.equal(await eventCount(versionId, 'APPROVED'), 2);
  assert.equal((await versionRow(versionId)).approval_id, second.approvalId);
  assert.equal(await consumedOutbox(first.approvalId), 1);
});

test('再次批准命中上一轮事件且审批或 Digest 不同时整笔回滚', async () => {
  const digest = DIGEST('u');
  const versionId = 'asset.r104.cycle.conflict@1.0.0';
  await insertAsset('asset.r104.cycle.conflict', versionId, digest);
  const first = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const approved = await transition(versionId, { to: 'APPROVED', approvalId: first.approvalId });
  assert.equal(approved.statusCode, 200, approved.body);
  const oldKey = (await pool.query(
    'SELECT idempotency_key FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state=$2 ORDER BY occurred_at, event_id LIMIT 1',
    [versionId, 'APPROVED'],
  )).rows[0].idempotency_key;
  const back = await transition(versionId, { to: 'EVALUATED' });
  assert.equal(back.statusCode, 200, back.body);
  const second = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const conflict = await transition(versionId, { to: 'APPROVED', approvalId: second.approvalId, idempotencyKey: oldKey });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json().error.code, 'ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT');
  await assertUnconsumed(second.approvalId, versionId, 'APPROVED', 1);
  assert.equal((await versionRow(versionId)).lifecycle_state, 'EVALUATED');
  assert.equal((await versionRow(versionId)).approval_id, first.approvalId);

  const digestVersion = 'asset.r104.cycle.digest@1.0.0';
  const digestAsset = 'asset.r104.cycle.digest';
  await insertAsset(digestAsset, digestVersion, digest);
  const bound = await makeApproved(bind(digestVersion, digest, 'ast.version.approve'));
  const digestKey = `asset-lifecycle:${digestVersion}:EVALUATED->APPROVED`;
  await pool.query(
    `INSERT INTO asset_lifecycle_event
       (event_id, idempotency_key, tenant_id, asset_id, asset_version_id, event_type, from_state, to_state, actor_type, actor, approval_id, content_digest)
     VALUES ($1,$2,'tenant-a',$3,$4,'ASSET_VERSION_APPROVED','EVALUATED','APPROVED','human','u.owner-a',$5,$6)`,
    ['ale.r104.cycle.digest', digestKey, digestAsset, digestVersion, bound.approvalId, DIGEST('z')],
  );
  const digestConflict = await transition(digestVersion, { to: 'APPROVED', approvalId: bound.approvalId, idempotencyKey: digestKey });
  assert.equal(digestConflict.statusCode, 409, digestConflict.body);
  assert.equal(digestConflict.json().error.code, 'ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT');
  await assertUnconsumed(bound.approvalId, digestVersion, 'APPROVED', 1);
  assert.equal((await versionRow(digestVersion)).lifecycle_state, 'EVALUATED');
  assert.equal((await versionRow(digestVersion)).approval_id, null);
});

test('并发再次批准只有当前这一轮能成功', async () => {
  const digest = DIGEST('v');
  const versionId = 'asset.r104.cycle.race@1.0.0';
  await insertAsset('asset.r104.cycle.race', versionId, digest);
  const first = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const approved = await transition(versionId, { to: 'APPROVED', approvalId: first.approvalId });
  assert.equal(approved.statusCode, 200, approved.body);
  const back = await transition(versionId, { to: 'EVALUATED' });
  assert.equal(back.statusCode, 200, back.body);
  const left = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const right = await makeApproved(bind(versionId, digest, 'ast.version.approve'));
  const [one, two] = await Promise.all([
    transition(versionId, { to: 'APPROVED', approvalId: left.approvalId }),
    transition(versionId, { to: 'APPROVED', approvalId: right.approvalId }),
  ]);
  const results = [one, two];
  assert.equal(results.filter((item) => item.statusCode === 200).length, 1, results.map((item) => item.body).join('\n'));
  assert.equal(results.filter((item) => item.statusCode === 409).length, 1);
  assert.equal(await eventCount(versionId, 'APPROVED'), 2);
  const facts = await Promise.all([approvalFact(left.approvalId), approvalFact(right.approvalId)]);
  const consumed = facts.filter((fact) => fact.status === 'CONSUMED');
  const waiting = facts.filter((fact) => fact.status === 'APPROVED' && fact.consumed_at == null);
  assert.equal(consumed.length, 1);
  assert.equal(waiting.length, 1);
  assert.equal(await consumedOutbox(left.approvalId) + await consumedOutbox(right.approvalId), 1);
  const version = await versionRow(versionId);
  assert.equal(version.lifecycle_state, 'APPROVED');
  assert.ok(version.approval_id === left.approvalId || version.approval_id === right.approvalId);
  assert.equal((await approvalFact(version.approval_id)).status, 'CONSUMED');
});
});
