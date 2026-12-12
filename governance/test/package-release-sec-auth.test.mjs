// PackageRelease approve 只消费 package-release-approve。market-agent-grant 不再能批准发布。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移。不是生产验收。
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test, { after, before, describe } from 'node:test';
import Fastify from 'fastify';

import { registerV1 } from '../src/v1.ts';
import { resolveAction } from '../src/action-registry.ts';
import {
  PACKAGE_RELEASE_FAIL_CLOSED, PACKAGE_RELEASE_TRANSITION_ACTION, packageReleaseResource,
} from '../src/package-release-auth.ts';
import {
  approvalPayloadHash, consumeApproval, consumeApprovalForAssetRelease, consumeApprovalForPackageRelease,
  createApproval, isApprovalError, PACKAGE_RELEASE_ID_PATTERN, registerSecApprovals,
} from '../src/sec-approvals.ts';
import {
  authzRows, grantPayload, grantRef, nonceFor, startDb, user,
} from './sec-approvals-fixture.mjs';

const DIGEST = (ch) => `sha256:${ch.repeat(64)}`;
const operator = { userId: 'u.release.op', roles: ['release-operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const approverOnly = { userId: 'u.release.approve', roles: ['release-approver-only'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const viewer = { userId: 'u.release.viewer', roles: ['viewer'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const foreign = { userId: 'u.release.foreign', roles: ['viewer'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const blocked = { userId: 'u.release.blocked', roles: ['release-blocked'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const multiHomeB = { userId: 'u.release.multi', roles: ['release-operator'], tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-b' };
const approverA = user('u.approver.a', 'rbr-release-approver');
const approverB = user('u.approver.b', 'rbr-release-approver');
const requesterHeaders = user('u.requester', 'rbr-release-approver');
const grantApproverA = user('u.grant.a', 'mkt-grant-approver');
const grantApproverB = user('u.grant.b', 'mkt-grant-approver');

let env;
let pool;
let app;
let seq = 0;
let savedEnv;

function bindRelease(releaseId, digest, action = PACKAGE_RELEASE_TRANSITION_ACTION.approve, resource = packageReleaseResource(releaseId)) {
  return { action, resource, packageReleaseId: releaseId, contentDigest: digest };
}

function releasePayload(binding, tenantId = 'tenant-a') {
  const payload = {
    schemaVersion: 'eaagp.package-release-approval/v1',
    tenantId,
    packageReleaseId: binding.packageReleaseId,
    contentDigest: binding.contentDigest,
    action: binding.action,
    resource: binding.resource,
  };
  for (const key of ['assetVersionId', 'releaseId', 'releaseContentDigest']) {
    if (binding[key] !== undefined) payload[key] = binding[key];
  }
  return payload;
}

async function approveVote(approvalId, payloadHash, headers) {
  const nonce = await nonceFor(app, approvalId, headers);
  assert.equal(nonce.statusCode, 200, nonce.body);
  return app.inject({
    method: 'POST', url: `/api/v1/approvals/${approvalId}/decide`, headers,
    payload: { decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: nonce.json().nonce },
  });
}

async function makeApproved(binding, { votes = 2, tenantId = 'tenant-a', requester = 'u.requester' } = {}) {
  const payload = releasePayload(binding, tenantId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const created = await createApproval(client, {
      principalId: requester, tenantIds: [tenantId], requestId: 'pkgrel-create', auditPool: pool,
    }, {
      kind: 'package-release-approve', tenantId, subjectType: 'PACKAGE_RELEASE', subjectRef: binding.packageReleaseId, payload,
    });
    await client.query('COMMIT');
    if (votes < 1) return created;
    const first = await approveVote(created.approvalId, created.payloadHash, approverA);
    assert.equal(first.statusCode, 200, first.body);
    if (votes > 1) {
      const second = await approveVote(created.approvalId, created.payloadHash, approverB);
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

async function seedRelease({ tenant = 'tenant-a', status = 'PENDING_APPROVAL', digest = DIGEST('1') } = {}) {
  seq += 1;
  const roleId = `role.pkgrel.${seq}`;
  const packageId = `rpkg.pkgrel.${seq}`;
  const artifactId = `ba.pkgrel.${seq}`;
  const releaseId = `rel.pkgrel.${seq}`;
  const evaluationId = `ev.pkgrel.${seq}`;
  await pool.query('INSERT INTO role_definition (id, name, tenant_id) VALUES ($1,$2,$3)', [roleId, roleId, tenant]);
  await pool.query('INSERT INTO role_package (id, role_id, version_label) VALUES ($1,$2,$3)', [packageId, roleId, '1']);
  await pool.query(
    'INSERT INTO build_artifact (id, role_package_id, runtime_type, content_digest) VALUES ($1,$2,$3,$4)',
    [artifactId, packageId, 'dsh', digest],
  );
  await pool.query(
    'INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ($1,$2,$3,$4)',
    [releaseId, artifactId, digest, status],
  );
  await pool.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at)
     VALUES ($1,$2,$3,$4,'ds.pkgrel','gate.pkgrel','passed',now())`,
    [evaluationId, tenant, artifactId, digest],
  );
  await pool.query(
    'INSERT INTO gate_decisions (id, evaluation_run_id, decision) VALUES ($1,$2,$3)',
    [`gd.pkgrel.${seq}`, evaluationId, 'passed'],
  );
  return { releaseId, artifactId, digest, tenant };
}

function call(url, { auth, body, noauth } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (noauth) headers['x-noauth'] = '1';
  else if (auth) headers['x-test-auth'] = JSON.stringify(auth);
  return app.inject({ method: 'POST', url, headers, payload: body ?? {} });
}

function approveCall(releaseId, body, auth = operator) {
  return call(`/api/v1/package-releases/${releaseId}/approve`, { auth, body });
}

async function rewritePayload(approvalId, patch) {
  const stored = (await pool.query('SELECT payload FROM approvals WHERE id=$1', [approvalId])).rows[0].payload;
  const payload = { ...(typeof stored === 'string' ? JSON.parse(stored) : stored), ...patch };
  await pool.query('UPDATE approvals SET payload=$2::jsonb, payload_hash=$3 WHERE id=$1', [
    approvalId, JSON.stringify(payload), approvalPayloadHash(payload),
  ]);
}

async function releaseRow(id) {
  return (await pool.query('SELECT status, signature, approved_by FROM package_release WHERE id=$1', [id])).rows[0];
}

async function approvalFact(id) {
  return (await pool.query(
    `SELECT status, consumed_at, consumed_package_release_id, consumed_asset_version_id, consumed_digest, action_execution_id
       FROM approvals WHERE id=$1`,
    [id],
  )).rows[0];
}

async function outboxCount(aggregateId, eventType) {
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id=$1 AND event_type=$2',
    [aggregateId, eventType],
  );
  return rows[0].n;
}

async function decisionsFor(releaseId) {
  const { rows } = await pool.query(
    'SELECT id, decision, reason, action FROM authorization_decisions WHERE resource=$1',
    [packageReleaseResource(releaseId)],
  );
  return rows;
}

async function decisionTotal() {
  return (await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n;
}

describe('package release sec auth', { concurrency: 1 }, () => {
  before(async () => {
    savedEnv = {
      AUTH_DISABLED: process.env.AUTH_DISABLED,
      RELEASE_SIGNING_PRIVATE_KEY: process.env.RELEASE_SIGNING_PRIVATE_KEY,
      RELEASE_SIGNING_PUBLIC_KEY: process.env.RELEASE_SIGNING_PUBLIC_KEY,
    };
    process.env.AUTH_DISABLED = 'false';
    const pair = generateKeyPairSync('ed25519');
    process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    env = await startDb('pkgrel');
    pool = env.pool;
    await pool.query(
      `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
        ('release-operator','package-release:*','rbr.release.approve',NULL,'allow'),
        ('release-operator','package-release:*','rbr.release.start',NULL,'allow'),
        ('release-operator','package-release:*','rbr.release.execute',NULL,'allow'),
        ('release-operator','package-release:*','rbr.release.pause',NULL,'allow'),
        ('release-operator','package-release:*','rbr.release.resume',NULL,'allow'),
        ('release-approver-only','package-release:*','rbr.release.approve',NULL,'allow'),
        ('release-blocked','package-release:*','rbr.release.approve',NULL,'deny')`,
    );
    app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      if (req.headers['x-noauth']) { req.auth = undefined; return; }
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
    registerV1(app, pool);
    await app.ready();
  });

  after(async () => {
    await app?.close();
    await env?.stop();
    for (const [key, value] of Object.entries(savedEnv ?? {})) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test('映射动作均已注册，activate 等没有对应动作', () => {
    for (const action of Object.values(PACKAGE_RELEASE_TRANSITION_ACTION)) {
      assert.equal(resolveAction(action).kind, 'canonical', action);
    }
    assert.deepEqual([...PACKAGE_RELEASE_FAIL_CLOSED], ['online-evaluate', 'activate', 'supersede']);
    assert.equal(resolveAction('rbr.release.approve').kind, 'canonical');
    assert.equal(resolveAction('rbr.release.approval.decide').kind, 'canonical');
  });

  test('v67 发布消费列可空，且不能和资产目标同时写入', async () => {
    const cols = (await pool.query(
      `SELECT column_name, is_nullable FROM information_schema.columns
        WHERE table_name='approvals' AND column_name='consumed_package_release_id'`,
    )).rows;
    assert.equal(cols.length, 1);
    assert.equal(cols[0].is_nullable, 'YES');
    const def = (await pool.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='approvals_consumption_target_chk'`,
    )).rows[0].def;
    assert.match(def, /consumed_package_release_id/);
    assert.match(def, /consumed_asset_version_id/);
    const created = await makeApproved(bindRelease('rel.constraint.only', DIGEST('c')));
    await assert.rejects(
      pool.query(
        `UPDATE approvals
            SET consumed_asset_version_id='asset.forged', consumed_package_release_id='rel.forged',
                consumed_digest=$2, consumed_action='rbr.release.approve', consumed_resource='package-release:rel.forged'
          WHERE id=$1`,
        [created.approvalId, DIGEST('c')],
      ),
      (error) => error.code === '23514',
    );
    const fact = await approvalFact(created.approvalId);
    assert.equal(fact.status, 'APPROVED');
    assert.equal(fact.consumed_package_release_id, null);
    assert.equal(fact.consumed_asset_version_id, null);
  });

  test('未认证、跨租户、无权限、显式 DENY 与 PDP 故障都拒绝且没有发布副作用', async () => {
    const digest = DIGEST('a');
    const seeded = await seedRelease({ digest });
    const created = await makeApproved(bindRelease(seeded.releaseId, digest));
    const before = await decisionTotal();
    const unauth = await call(`/api/v1/package-releases/${seeded.releaseId}/approve`, {
      noauth: true, body: { approvalId: created.approvalId },
    });
    assert.equal(unauth.statusCode, 401, unauth.body);
    assert.equal(unauth.json().error.code, 'AUTHENTICATED_APPROVER_REQUIRED');
    assert.equal(await decisionTotal(), before);
    assert.equal((await releaseRow(seeded.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal((await approvalFact(created.approvalId)).status, 'APPROVED');

    const missing = await approveCall('rel.pkgrel.missing', { approvalId: created.approvalId });
    assert.equal(missing.statusCode, 404, missing.body);
    assert.equal(missing.json().error.code, 'RELEASE_NOT_FOUND');
    assert.equal(missing.json().error.decisionId, undefined);
    assert.equal((await decisionsFor('rel.pkgrel.missing')).length, 0);

    const cross = await approveCall(seeded.releaseId, { approvalId: created.approvalId }, foreign);
    assert.equal(cross.statusCode, 404, cross.body);
    assert.equal(cross.json().error.code, 'RELEASE_NOT_FOUND');
    assert.equal(cross.json().error.decisionId, undefined);
    assert.equal(JSON.stringify(cross.json().error), JSON.stringify(missing.json().error));
    const crossDecisions = await decisionsFor(seeded.releaseId);
    assert.ok(crossDecisions.some((row) => row.decision === 'DENY' || row.decision === 'PERMIT'));
    assert.equal((await releaseRow(seeded.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal((await approvalFact(created.approvalId)).consumed_at, null);

    const noPerm = await approveCall(seeded.releaseId, { approvalId: created.approvalId }, viewer);
    assert.equal(noPerm.statusCode, 403, noPerm.body);
    assert.equal(noPerm.json().error.code, 'ACTION_DENIED');
    assert.match(noPerm.json().error.decisionId, /^dec_/);
    const viewerDecision = (await decisionsFor(seeded.releaseId)).find((row) => row.id === noPerm.json().error.decisionId);
    assert.equal(viewerDecision.decision, 'DENY');
    assert.equal(viewerDecision.reason, 'NO_MATCHING_POLICY');
    assert.equal(viewerDecision.action, 'rbr.release.approve');

    const denied = await approveCall(seeded.releaseId, { approvalId: created.approvalId }, blocked);
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal(denied.json().error.code, 'ACTION_DENIED');
    assert.match(denied.json().error.decisionId, /^dec_/);
    const denyRow = (await decisionsFor(seeded.releaseId)).find((row) => row.id === denied.json().error.decisionId);
    assert.equal(denyRow.decision, 'DENY');
    assert.equal(denyRow.reason, 'EXPLICIT_DENY');
    assert.equal((await releaseRow(seeded.releaseId)).signature, null);
    assert.equal(await outboxCount(seeded.releaseId, 'releases.approved'), 0);
    assert.equal(await outboxCount(created.approvalId, 'approval.consumed.v1'), 0);
    const denyAudit = (await authzRows(pool, packageReleaseResource(seeded.releaseId))).filter((row) => row.allowed === false);
    assert.ok(denyAudit.length >= 1);

    const decisionsBeforeOutage = await decisionTotal();
    await pool.query('ALTER TABLE policy RENAME TO policy_pkgrel_unavailable');
    try {
      const unavailable = await approveCall(seeded.releaseId, { approvalId: created.approvalId });
      assert.equal(unavailable.statusCode, 503, unavailable.body);
      assert.equal(unavailable.json().error.code, 'AUTHORIZATION_UNAVAILABLE');
      assert.equal(unavailable.json().error.decisionId, undefined);
    } finally {
      await pool.query('ALTER TABLE policy_pkgrel_unavailable RENAME TO policy');
    }
    assert.equal(await decisionTotal(), decisionsBeforeOutage);
    assert.equal((await releaseRow(seeded.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal((await approvalFact(created.approvalId)).status, 'APPROVED');

    await pool.query('ALTER TABLE authorization_decisions RENAME TO authorization_decisions_pkgrel_down');
    try {
      const unrecorded = await approveCall(seeded.releaseId, { approvalId: created.approvalId });
      assert.equal(unrecorded.statusCode, 503, unrecorded.body);
      assert.equal(unrecorded.json().error.code, 'AUTHORIZATION_UNAVAILABLE');
    } finally {
      await pool.query('ALTER TABLE authorization_decisions_pkgrel_down RENAME TO authorization_decisions');
    }
    assert.equal((await releaseRow(seeded.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal((await approvalFact(created.approvalId)).consumed_at, null);
  });

  test('四眼审批消费后批准，签名与 Outbox 一次写入，资产列保持为空', async () => {
    const digest = DIGEST('b');
    const seeded = await seedRelease({ digest });
    const created = await makeApproved(bindRelease(seeded.releaseId, digest));
    const approved = await approveCall(seeded.releaseId, { approvalId: created.approvalId });
    assert.equal(approved.statusCode, 200, approved.body);
    assert.equal(approved.json().status, 'APPROVED');
    assert.equal(approved.json().idempotentReplay, false);
    assert.equal(approved.json().approved_by, operator.userId);
    assert.match(approved.json().signature, /^ed25519:/);
    const fact = await approvalFact(created.approvalId);
    assert.equal(fact.status, 'CONSUMED');
    const typed = (await pool.query('SELECT approval_type, activation_state FROM approvals WHERE id=$1', [created.approvalId])).rows[0];
    assert.equal(typed.approval_type, 'package-release-approve');
    assert.equal(typed.activation_state, 'N/A');
    assert.ok(fact.consumed_at);
    assert.equal(fact.consumed_package_release_id, seeded.releaseId);
    assert.equal(fact.consumed_digest, digest);
    assert.equal(fact.consumed_asset_version_id, null);
    assert.equal(fact.action_execution_id, null);
    assert.equal(await outboxCount(seeded.releaseId, 'releases.approved'), 1);
    assert.equal(await outboxCount(created.approvalId, 'approval.consumed.v1'), 1);
    const allow = (await authzRows(pool, `approval:${created.approvalId}`)).filter((row) => row.allowed && row.scope.reason === 'APPROVAL_CONSUMED');
    assert.equal(allow.length, 1);
    const permit = (await decisionsFor(seeded.releaseId)).filter((row) => row.decision === 'PERMIT');
    assert.ok(permit.length >= 1);

    const replay = await approveCall(seeded.releaseId, { approvalId: created.approvalId });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.json().idempotentReplay, true);
    assert.equal(replay.json().signature, approved.json().signature);
    assert.equal(await outboxCount(seeded.releaseId, 'releases.approved'), 1);
    assert.equal(await outboxCount(created.approvalId, 'approval.consumed.v1'), 1);
    assert.equal((await authzRows(pool, `approval:${created.approvalId}`)).filter((row) => row.allowed && row.scope.reason === 'APPROVAL_CONSUMED').length, 1);

    const execution = await pool.connect();
    try {
      await execution.query('BEGIN');
      await assert.rejects(
        consumeApproval(execution, { principalId: operator.userId, tenantIds: ['tenant-a'], auditPool: pool }, {
          approvalId: created.approvalId, actionExecutionId: 'axe.pkgrel',
        }),
        (error) => isApprovalError(error) && error.code === 'APPROVAL_ALREADY_CONSUMED',
      );
      await execution.query('ROLLBACK');
    } finally {
      execution.release();
    }
    const assetTry = await pool.connect();
    try {
      await assetTry.query('BEGIN');
      await assert.rejects(
        consumeApprovalForAssetRelease(assetTry, { principalId: operator.userId, tenantIds: ['tenant-a'], auditPool: pool }, {
          approvalId: created.approvalId, tenantId: 'tenant-a', action: 'ast.version.approve',
          resource: 'asset.pkgrel', assetVersionId: 'asset.pkgrel', digest,
        }),
        (error) => isApprovalError(error) && error.code === 'APPROVAL_ALREADY_CONSUMED',
      );
      await assetTry.query('ROLLBACK');
    } finally {
      assetTry.release();
    }
    const after = await approvalFact(created.approvalId);
    assert.equal(after.consumed_asset_version_id, null);
    assert.equal(after.action_execution_id, null);
    assert.equal(after.consumed_package_release_id, seeded.releaseId);
  });

  test('假审批、错租户、错目标、过期、撤销、自批和四眼不足都不留下 APPROVED', async () => {
    const digest = DIGEST('d');
    const seeded = await seedRelease({ digest });
    const missingId = await approveCall(seeded.releaseId, { approvalId: 'apr.pkgrel.missing' });
    assert.equal(missingId.statusCode, 404, missingId.body);
    assert.equal(missingId.json().error.code, 'APPROVAL_NOT_FOUND');
    assert.match(missingId.json().error.decisionId, /^dec_/);
    const noId = await approveCall(seeded.releaseId, {});
    assert.equal(noId.statusCode, 400, noId.body);
    assert.equal(noId.json().error.code, 'APPROVAL_ID_REQUIRED');

    const otherRelease = await seedRelease({ digest: DIGEST('e'), tenant: 'tenant-b' });
    const wrongTenantApproval = await makeApproved(bindRelease(otherRelease.releaseId, DIGEST('e')));
    const both = { ...operator, tenantIds: ['tenant-a', 'tenant-b'], defaultTenantId: 'tenant-b' };
    const wrongTenant = await approveCall(otherRelease.releaseId, { approvalId: wrongTenantApproval.approvalId }, both);
    assert.equal(wrongTenant.statusCode, 409, wrongTenant.body);
    assert.equal(wrongTenant.json().error.code, 'APPROVAL_TENANT_MISMATCH');
    assert.equal((await releaseRow(otherRelease.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal((await approvalFact(wrongTenantApproval.approvalId)).status, 'APPROVED');

    const cases = [
      ['APPROVAL_DIGEST_MISMATCH', bindRelease(seeded.releaseId, DIGEST('f')), null],
      ['APPROVAL_RELEASE_MISMATCH', bindRelease('rel.pkgrel.other', digest), { resource: packageReleaseResource(seeded.releaseId) }],
      ['APPROVAL_ACTION_MISMATCH', bindRelease(seeded.releaseId, digest), { action: 'rbr.release.start' }],
      ['APPROVAL_RESOURCE_MISMATCH', bindRelease(seeded.releaseId, digest), { resource: 'package-release:other' }],
      ['APPROVAL_TARGET_UNBOUND', bindRelease(seeded.releaseId, digest), { assetVersionId: seeded.releaseId }],
    ];
    for (const [code, binding, patch] of cases) {
      const created = await makeApproved(binding);
      if (patch) await rewritePayload(created.approvalId, patch);
      const res = await approveCall(seeded.releaseId, { approvalId: created.approvalId });
      assert.equal(res.statusCode, 409, `${code} ${res.body}`);
      assert.equal(res.json().error.code, code);
      assert.equal((await approvalFact(created.approvalId)).status, 'APPROVED');
      assert.equal((await approvalFact(created.approvalId)).consumed_asset_version_id, null);
      assert.equal((await approvalFact(created.approvalId)).consumed_at, null);
    }
    assert.equal((await releaseRow(seeded.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal(await outboxCount(seeded.releaseId, 'releases.approved'), 0);

    const expiredSeed = await seedRelease({ digest });
    const revokedSeed = await seedRelease({ digest });
    const expired = await makeApproved(bindRelease(expiredSeed.releaseId, digest));
    const revoked = await makeApproved(bindRelease(revokedSeed.releaseId, digest));
    await pool.query("UPDATE approvals SET expires_at = now() - interval '1 hour' WHERE id=$1", [expired.approvalId]);
    await pool.query("UPDATE approvals SET status='REVOKED' WHERE id=$1", [revoked.approvalId]);
    const expiredRes = await approveCall(expiredSeed.releaseId, { approvalId: expired.approvalId });
    const revokedRes = await approveCall(revokedSeed.releaseId, { approvalId: revoked.approvalId });
    assert.equal(expiredRes.statusCode, 409, expiredRes.body);
    assert.equal(expiredRes.json().error.code, 'APPROVAL_EXPIRED');
    assert.equal(revokedRes.statusCode, 409, revokedRes.body);
    assert.equal(revokedRes.json().error.code, 'APPROVAL_REVOKED');
    assert.equal((await approvalFact(expired.approvalId)).status, 'APPROVED');
    assert.equal((await releaseRow(expiredSeed.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal((await releaseRow(revokedSeed.releaseId)).status, 'PENDING_APPROVAL');

    const shortSeed = await seedRelease({ digest });
    const short = await makeApproved(bindRelease(shortSeed.releaseId, digest), { votes: 1 });
    await pool.query("UPDATE approvals SET status='APPROVED', decided_at=now() WHERE id=$1", [short.approvalId]);
    const shortRes = await approveCall(shortSeed.releaseId, { approvalId: short.approvalId });
    assert.equal(shortRes.statusCode, 409, shortRes.body);
    assert.equal(shortRes.json().error.code, 'APPROVAL_SECOND_APPROVER_REQUIRED');
    assert.equal((await releaseRow(shortSeed.releaseId)).status, 'PENDING_APPROVAL');

    const selfSeed = await seedRelease({ digest });
    const self = await makeApproved(bindRelease(selfSeed.releaseId, digest));
    await pool.query('UPDATE approvals SET requester_principal_id=$2 WHERE id=$1', [self.approvalId, 'u.approver.a']);
    const selfRes = await approveCall(selfSeed.releaseId, { approvalId: self.approvalId });
    assert.equal(selfRes.statusCode, 403, selfRes.body);
    assert.equal(selfRes.json().error.code, 'APPROVAL_SOD_VIOLATION');
    assert.equal((await approvalFact(self.approvalId)).status, 'APPROVED');
    assert.equal((await releaseRow(selfSeed.releaseId)).status, 'PENDING_APPROVAL');

    const namedSeed = await seedRelease({ digest });
    const named = await makeApproved(bindRelease(namedSeed.releaseId, digest));
    const namedRes = await approveCall(namedSeed.releaseId, { approvalId: named.approvalId, approverId: 'u.not.approver' });
    assert.equal(namedRes.statusCode, 409, namedRes.body);
    assert.equal(namedRes.json().error.code, 'APPROVAL_APPROVER_MISMATCH');
    assert.equal((await approvalFact(named.approvalId)).consumed_at, null);
    assert.equal((await releaseRow(namedSeed.releaseId)).status, 'PENDING_APPROVAL');
  });

  test('其他 kind 即使携带四键也不能被 PackageRelease 消费', async () => {
    const digest = DIGEST('0');
    const otherKinds = [
      'market-agent-grant', 'market-listing-review', 'market-automation-subscribe', 'market-grant-bulk-revoke',
      'market-install', 'action', 'release', 'break-glass',
    ];
    for (const kind of otherKinds) {
      const seeded = await seedRelease({ digest });
      const created = await makeApproved(bindRelease(seeded.releaseId, digest));
      await pool.query('UPDATE approvals SET approval_type=$2 WHERE id=$1', [created.approvalId, kind]);
      const stored = (await pool.query('SELECT approval_type, payload, status FROM approvals WHERE id=$1', [created.approvalId])).rows[0];
      const payload = typeof stored.payload === 'string' ? JSON.parse(stored.payload) : stored.payload;
      assert.equal(stored.approval_type, kind);
      assert.equal(stored.status, 'APPROVED');
      assert.equal(payload.action, PACKAGE_RELEASE_TRANSITION_ACTION.approve);
      assert.equal(payload.resource, packageReleaseResource(seeded.releaseId));
      assert.equal(payload.packageReleaseId, seeded.releaseId);
      assert.equal(payload.contentDigest, digest);

      const res = await approveCall(seeded.releaseId, { approvalId: created.approvalId });
      assert.equal(res.statusCode, 409, `${kind} ${res.body}`);
      assert.equal(res.json().error.code, 'APPROVAL_KIND_MISMATCH');
      const fact = await approvalFact(created.approvalId);
      assert.equal(fact.status, 'APPROVED');
      assert.equal(fact.consumed_at, null);
      assert.equal(fact.consumed_package_release_id, null);
      assert.equal(fact.consumed_asset_version_id, null);
      assert.equal(fact.action_execution_id, null);
      assert.equal((await releaseRow(seeded.releaseId)).status, 'PENDING_APPROVAL');
      assert.equal((await releaseRow(seeded.releaseId)).signature, null);
      assert.equal(await outboxCount(seeded.releaseId, 'releases.approved'), 0);
      assert.equal(await outboxCount(created.approvalId, 'approval.consumed.v1'), 0);
      const denies = (await authzRows(pool, `approval:${created.approvalId}`)).filter((row) => row.allowed === false && row.scope.reason === 'APPROVAL_KIND_MISMATCH');
      assert.equal(denies.length, 1);
      assert.equal(denies[0].scope.dataScope.kind, kind);
    }
  });

  test('同一审批不能批准另一个 Release，并发消费只有一个成功', async () => {
    const digest = DIGEST('9');
    const first = await seedRelease({ digest });
    const second = await seedRelease({ digest: DIGEST('8') });
    const created = await makeApproved(bindRelease(first.releaseId, digest));
    const ok = await approveCall(first.releaseId, { approvalId: created.approvalId });
    assert.equal(ok.statusCode, 200, ok.body);
    const conflict = await approveCall(second.releaseId, { approvalId: created.approvalId });
    assert.equal(conflict.statusCode, 409, conflict.body);
    assert.equal(conflict.json().error.code, 'APPROVAL_ALREADY_CONSUMED');
    assert.equal((await releaseRow(second.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal(await outboxCount(second.releaseId, 'releases.approved'), 0);
    assert.equal((await approvalFact(created.approvalId)).consumed_package_release_id, first.releaseId);

    const other = await makeApproved(bindRelease(first.releaseId, digest));
    const replayMismatch = await approveCall(first.releaseId, { approvalId: other.approvalId });
    assert.equal(replayMismatch.statusCode, 409, replayMismatch.body);
    assert.equal(replayMismatch.json().error.code, 'PACKAGE_RELEASE_REPLAY_MISMATCH');
    assert.equal((await approvalFact(other.approvalId)).status, 'APPROVED');
    assert.equal((await approvalFact(other.approvalId)).consumed_at, null);
    assert.equal(await outboxCount(first.releaseId, 'releases.approved'), 1);

    const raceDigest = DIGEST('7');
    const race = await makeApproved(bindRelease('rel.pkgrel.race', raceDigest));
    const ctx = { principalId: operator.userId, tenantIds: ['tenant-a'], requestId: 'pkgrel-race', auditPool: pool };
    const matching = {
      approvalId: race.approvalId, tenantId: 'tenant-a', action: PACKAGE_RELEASE_TRANSITION_ACTION.approve,
      resource: packageReleaseResource('rel.pkgrel.race'), packageReleaseId: 'rel.pkgrel.race', digest: raceDigest,
    };
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    let winner = false;
    try {
      await c1.query('BEGIN');
      const firstConsume = await consumeApprovalForPackageRelease(c1, ctx, matching);
      assert.equal(firstConsume.idempotentReplay, false);
      const loser = (async () => {
        await c2.query('BEGIN');
        try {
          await consumeApprovalForPackageRelease(c2, ctx, { ...matching, packageReleaseId: 'rel.pkgrel.other', resource: packageReleaseResource('rel.pkgrel.other') });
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
    const raced = await approvalFact(race.approvalId);
    assert.equal(raced.status, 'CONSUMED');
    assert.equal(raced.consumed_package_release_id, 'rel.pkgrel.race');
    assert.equal(raced.consumed_asset_version_id, null);

    const httpSeed = await seedRelease({ digest: DIGEST('6') });
    const httpApproval = await makeApproved(bindRelease(httpSeed.releaseId, DIGEST('6')));
    const [left, right] = await Promise.all([
      approveCall(httpSeed.releaseId, { approvalId: httpApproval.approvalId }),
      approveCall(httpSeed.releaseId, { approvalId: httpApproval.approvalId }),
    ]);
    for (const res of [left, right]) assert.equal(res.statusCode, 200, res.body);
    const replays = [left, right].filter((res) => res.json().idempotentReplay === true);
    const firsts = [left, right].filter((res) => res.json().idempotentReplay === false);
    assert.equal(firsts.length, 1);
    assert.equal(replays.length, 1);
    assert.equal(await outboxCount(httpSeed.releaseId, 'releases.approved'), 1);
    assert.equal(await outboxCount(httpApproval.approvalId, 'approval.consumed.v1'), 1);
    assert.equal((await releaseRow(httpSeed.releaseId)).status, 'APPROVED');
  });

  test('消费成功后签名失败会整笔回滚', async () => {
    const digest = DIGEST('5');
    const seeded = await seedRelease({ digest });
    const created = await makeApproved(bindRelease(seeded.releaseId, digest));
    const savedKey = process.env.RELEASE_SIGNING_PRIVATE_KEY;
    const savedPub = process.env.RELEASE_SIGNING_PUBLIC_KEY;
    delete process.env.RELEASE_SIGNING_PRIVATE_KEY;
    delete process.env.RELEASE_SIGNING_PUBLIC_KEY;
    try {
      const failed = await approveCall(seeded.releaseId, { approvalId: created.approvalId });
      assert.equal(failed.statusCode, 503, failed.body);
      assert.equal(failed.json().error.code, 'RELEASE_SIGNING_KEY_REQUIRED');
    } finally {
      process.env.RELEASE_SIGNING_PRIVATE_KEY = savedKey;
      process.env.RELEASE_SIGNING_PUBLIC_KEY = savedPub;
    }
    const fact = await approvalFact(created.approvalId);
    assert.equal(fact.status, 'APPROVED');
    assert.equal(fact.consumed_at, null);
    assert.equal(fact.consumed_package_release_id, null);
    assert.equal(await outboxCount(created.approvalId, 'approval.consumed.v1'), 0);
    assert.equal(await outboxCount(seeded.releaseId, 'releases.approved'), 0);
    const row = await releaseRow(seeded.releaseId);
    assert.equal(row.status, 'PENDING_APPROVAL');
    assert.equal(row.signature, null);
    const consumedAllow = (await authzRows(pool, `approval:${created.approvalId}`)).filter((item) => item.allowed && item.scope.reason === 'APPROVAL_CONSUMED');
    assert.equal(consumedAllow.length, 0);
  });

  test('reject、canary、rollout、activate 校验认证、租户、PDP 和前置状态', async () => {
    const digest = DIGEST('4');
    const pending = await seedRelease({ digest });
    const unauth = await call(`/api/v1/package-releases/${pending.releaseId}/canary`, { noauth: true });
    assert.equal(unauth.statusCode, 401, unauth.body);
    const cross = await call(`/api/v1/package-releases/${pending.releaseId}/rollout`, { auth: foreign });
    assert.equal(cross.statusCode, 404, cross.body);
    assert.equal(cross.json().error.decisionId, undefined);
    assert.ok((await decisionsFor(pending.releaseId)).length >= 1);
    const denied = await call(`/api/v1/package-releases/${pending.releaseId}/canary`, { auth: blocked });
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal(denied.json().error.code, 'ACTION_DENIED');
    assert.match(denied.json().error.decisionId, /^dec_/);
    assert.equal((await decisionsFor(pending.releaseId)).find((row) => row.id === denied.json().error.decisionId).decision, 'DENY');

    const earlyCanary = await call(`/api/v1/package-releases/${pending.releaseId}/canary`, { auth: operator });
    assert.equal(earlyCanary.statusCode, 409, earlyCanary.body);
    assert.equal(earlyCanary.json().error.code, 'RELEASE_INVALID_TRANSITION');
    assert.equal((await releaseRow(pending.releaseId)).status, 'PENDING_APPROVAL');
    const earlyRollout = await call(`/api/v1/package-releases/${pending.releaseId}/rollout`, { auth: operator });
    assert.equal(earlyRollout.statusCode, 409, earlyRollout.body);
    assert.equal((await releaseRow(pending.releaseId)).status, 'PENDING_APPROVAL');

    const rejected = await call(`/api/v1/package-releases/${pending.releaseId}/reject`, { auth: operator });
    assert.equal(rejected.statusCode, 200, rejected.body);
    assert.equal(rejected.json().status, 'REJECTED');
    assert.equal(rejected.json().approved_by, operator.userId);
    const rejectAgain = await call(`/api/v1/package-releases/${pending.releaseId}/canary`, { auth: operator });
    assert.equal(rejectAgain.statusCode, 409, rejectAgain.body);
    assert.equal((await releaseRow(pending.releaseId)).status, 'REJECTED');

    const live = await seedRelease({ digest: DIGEST('3') });
    const created = await makeApproved(bindRelease(live.releaseId, DIGEST('3')));
    const approved = await approveCall(live.releaseId, { approvalId: created.approvalId }, approverOnly);
    assert.equal(approved.statusCode, 200, approved.body);
    const cannotStart = await call(`/api/v1/package-releases/${live.releaseId}/canary`, { auth: approverOnly });
    assert.equal(cannotStart.statusCode, 403, cannotStart.body);
    assert.equal(cannotStart.json().error.code, 'ACTION_DENIED');
    assert.equal((await releaseRow(live.releaseId)).status, 'APPROVED');

    const canary = await call(`/api/v1/package-releases/${live.releaseId}/canary`, { auth: operator });
    assert.equal(canary.statusCode, 200, canary.body);
    assert.equal(canary.json().status, 'CANARY');
    const rolloutEarly = await call(`/api/v1/package-releases/${live.releaseId}/rollout`, { auth: operator });
    assert.equal(rolloutEarly.statusCode, 409, rolloutEarly.body);
    assert.equal((await releaseRow(live.releaseId)).status, 'CANARY');
    const paused = await call(`/api/v1/package-releases/${live.releaseId}/pause`, { auth: operator });
    assert.equal(paused.statusCode, 200, paused.body);
    assert.equal(paused.json().status, 'PAUSED');
    const resumed = await call(`/api/v1/package-releases/${live.releaseId}/resume`, { auth: operator });
    assert.equal(resumed.statusCode, 200, resumed.body);
    assert.equal(resumed.json().status, 'CANARY');

    await pool.query("UPDATE package_release SET status='ONLINE_EVALUATING' WHERE id=$1", [live.releaseId]);
    const rollout = await call(`/api/v1/package-releases/${live.releaseId}/rollout`, { auth: operator });
    assert.equal(rollout.statusCode, 200, rollout.body);
    assert.equal(rollout.json().status, 'ROLLOUT');
    const activate = await call(`/api/v1/package-releases/${live.releaseId}/activate`, { auth: operator });
    assert.equal(activate.statusCode, 403, activate.body);
    assert.equal(activate.json().error.code, 'ACTION_NOT_REGISTERED');
    assert.equal(activate.json().error.decisionId, undefined);
    assert.equal((await releaseRow(live.releaseId)).status, 'ROLLOUT');
    const activateForeign = await call(`/api/v1/package-releases/${live.releaseId}/activate`, { auth: foreign });
    assert.equal(activateForeign.statusCode, 404, activateForeign.body);
    assert.equal(activateForeign.json().error.code, 'RELEASE_NOT_FOUND');
    const online = await call(`/api/v1/package-releases/${live.releaseId}/online-evaluate`, { auth: operator });
    assert.equal(online.statusCode, 403, online.body);
    assert.equal(online.json().error.code, 'ACTION_NOT_REGISTERED');
    const supersede = await call(`/api/v1/package-releases/${live.releaseId}/supersede`, { auth: operator });
    assert.equal(supersede.statusCode, 403, supersede.body);
    assert.equal(supersede.json().error.code, 'ACTION_NOT_REGISTERED');
    assert.equal((await releaseRow(live.releaseId)).status, 'ROLLOUT');
    assert.equal((await decisionsFor(live.releaseId)).filter((row) => row.action === 'rbr.release.execute' && row.decision === 'PERMIT').length >= 1, true);
  });

  test('多租户默认租户不是属主时，允许 Decision 和审计仍记在 Release 属主租户', async () => {
    const digest = DIGEST('6');
    const seeded = await seedRelease({ tenant: 'tenant-a', digest });
    const created = await makeApproved(bindRelease(seeded.releaseId, digest));
    const approved = await approveCall(seeded.releaseId, { approvalId: created.approvalId }, multiHomeB);
    assert.equal(approved.statusCode, 200, approved.body);
    assert.equal(approved.json().status, 'APPROVED');
    assert.equal(approved.json().idempotentReplay, false);
    assert.equal(approved.json().approved_by, multiHomeB.userId);
    const permits = (await pool.query(
      'SELECT tenant_id, decision FROM authorization_decisions WHERE resource=$1 AND decision=$2',
      [packageReleaseResource(seeded.releaseId), 'PERMIT'],
    )).rows;
    assert.ok(permits.length >= 1);
    for (const row of permits) assert.equal(row.tenant_id, 'tenant-a');
    const allow = (await authzRows(pool, packageReleaseResource(seeded.releaseId)))
      .filter((item) => item.allowed && item.scope.reason === 'PACKAGE_RELEASE_APPROVED');
    assert.equal(allow.length, 1);
    assert.equal(allow[0].scope.dataScope.tenantId, 'tenant-a');
    assert.equal(await outboxCount(seeded.releaseId, 'releases.approved'), 1);

    const otherDigest = DIGEST('7');
    const other = await seedRelease({ tenant: 'tenant-c', digest: otherDigest });
    const unused = await makeApproved(bindRelease(other.releaseId, otherDigest));
    const hidden = await approveCall(other.releaseId, { approvalId: unused.approvalId }, multiHomeB);
    assert.equal(hidden.statusCode, 404, hidden.body);
    assert.equal(hidden.json().error.code, 'RELEASE_NOT_FOUND');
    assert.equal(hidden.json().error.decisionId, undefined);
    const hiddenRow = await releaseRow(other.releaseId);
    assert.equal(hiddenRow.status, 'PENDING_APPROVAL');
    assert.equal(hiddenRow.signature, null);
    const unusedFact = await approvalFact(unused.approvalId);
    assert.equal(unusedFact.status, 'APPROVED');
    assert.equal(unusedFact.consumed_at, null);
    assert.equal(unusedFact.consumed_package_release_id, null);
    assert.equal(await outboxCount(other.releaseId, 'releases.approved'), 0);
    assert.equal(await outboxCount(unused.approvalId, 'approval.consumed.v1'), 0);
  });

  test('subjectRef 接受发布 id 字符集，错 kind 字段在创建时拒绝', async () => {
    const digest = DIGEST('0');
    const customId = 'caller-release_1';
    const timedId = `rel.${Date.now()}`;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const custom = await createApproval(client, {
        principalId: 'u.requester', tenantIds: ['tenant-a'], requestId: 'pkgrel-subject', auditPool: pool,
      }, {
        kind: 'package-release-approve', tenantId: 'tenant-a', subjectType: 'PACKAGE_RELEASE', subjectRef: customId,
        payload: releasePayload(bindRelease(customId, digest)),
      });
      const timed = await createApproval(client, {
        principalId: 'u.requester', tenantIds: ['tenant-a'], requestId: 'pkgrel-subject-rel', auditPool: pool,
      }, {
        kind: 'package-release-approve', tenantId: 'tenant-a', subjectType: 'PACKAGE_RELEASE', subjectRef: timedId,
        payload: releasePayload(bindRelease(timedId, digest)),
      });
      await client.query('COMMIT');
      assert.equal(custom.status, 'PENDING');
      assert.equal(timed.status, 'PENDING');
      const rows = (await pool.query('SELECT subject_ref FROM approvals WHERE id = ANY($1::text[]) ORDER BY subject_ref', [[custom.approvalId, timed.approvalId]])).rows;
      assert.deepEqual(rows.map((row) => row.subject_ref).sort(), [customId, timedId].sort());
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    await assert.rejects(
      makeApproved(bindRelease('rel.bad id', digest)),
      (error) => isApprovalError(error) && error.code === 'APPROVAL_SUBJECT_INVALID',
    );
    const mismatch = await pool.connect();
    try {
      await mismatch.query('BEGIN');
      await assert.rejects(createApproval(mismatch, {
        principalId: 'u.requester', tenantIds: ['tenant-a'], requestId: 'pkgrel-subject-mismatch', auditPool: pool,
      }, {
        kind: 'package-release-approve', tenantId: 'tenant-a', subjectType: 'PACKAGE_RELEASE', subjectRef: 'rel.subject.other',
        payload: releasePayload(bindRelease('rel.subject.one', digest)),
      }), (error) => isApprovalError(error) && error.code === 'APPROVAL_SUBJECT_INVALID');
    } finally {
      await mismatch.query('ROLLBACK').catch(() => {});
      mismatch.release();
    }
    for (const extra of [
      { releaseId: 'rel.same' },
      { releaseContentDigest: digest },
      { assetVersionId: 'asset.same' },
    ]) {
      await assert.rejects(
        makeApproved({ ...bindRelease(`rel.forbidden.${extra.releaseId ? 'id' : extra.assetVersionId ? 'asset' : 'digest'}`, digest), ...extra }),
        (error) => isApprovalError(error) && error.code === 'APPROVAL_PAYLOAD_INVALID',
      );
    }
    await assert.rejects(
      makeApproved(bindRelease('rel.bad.action', digest, 'rbr.release.start')),
      (error) => isApprovalError(error) && error.code === 'APPROVAL_PAYLOAD_INVALID',
    );
  });

  test('四眼的第二票不能来自申请人，grant 角色不能决定新 kind', async () => {
    const digest = DIGEST('2');
    const seeded = await seedRelease({ digest });
    const partial = await makeApproved(bindRelease(seeded.releaseId, digest), { votes: 1 });
    const requesterVote = await nonceFor(app, partial.approvalId, requesterHeaders);
    assert.equal(requesterVote.statusCode, 403, requesterVote.body);
    assert.equal(requesterVote.json().error.code, 'APPROVAL_SOD_VIOLATION');
    assert.equal((await releaseRow(seeded.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal((await approvalFact(partial.approvalId)).status, 'PENDING');

    const grantVote = await nonceFor(app, partial.approvalId, grantApproverA);
    assert.equal(grantVote.statusCode, 403, grantVote.body);
    assert.equal(grantVote.json().error.code, 'AUTHZ_DENIED');
    assert.equal((await approvalFact(partial.approvalId)).consumed_at, null);

    const grantPayloadBody = grantPayload({ tenantId: 'tenant-a' });
    const grantClient = await pool.connect();
    let grantId;
    try {
      await grantClient.query('BEGIN');
      grantId = (await createApproval(grantClient, {
        principalId: 'u.requester', tenantIds: ['tenant-a'], requestId: 'pkgrel-grant-role', auditPool: pool,
      }, {
        kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: grantPayloadBody,
      })).approvalId;
      await grantClient.query('COMMIT');
    } catch (error) {
      await grantClient.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      grantClient.release();
    }
    const releaseRole = await nonceFor(app, grantId, approverA);
    assert.equal(releaseRole.statusCode, 403, releaseRole.body);
    assert.equal(releaseRole.json().error.code, 'AUTHZ_DENIED');
  });

  test('硬切换后 market-agent-grant 即使字段碰巧对齐也不能批准发布', async () => {
    const digest = DIGEST('0');
    const seeded = await seedRelease({ digest });
    const payload = grantPayload({
      tenantId: 'tenant-a',
      releaseId: seeded.releaseId,
      releaseContentDigest: digest,
      packageReleaseId: seeded.releaseId,
      contentDigest: digest,
      action: PACKAGE_RELEASE_TRANSITION_ACTION.approve,
      resource: packageReleaseResource(seeded.releaseId),
    });
    const client = await pool.connect();
    let created;
    try {
      await client.query('BEGIN');
      created = await createApproval(client, {
        principalId: 'u.requester', tenantIds: ['tenant-a'], requestId: 'pkgrel-old-kind', auditPool: pool,
      }, {
        kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload,
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    const first = await approveVote(created.approvalId, created.payloadHash, grantApproverA);
    const second = await approveVote(created.approvalId, created.payloadHash, grantApproverB);
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(second.statusCode, 200, second.body);
    assert.equal(second.json().status, 'APPROVED');
    const res = await approveCall(seeded.releaseId, { approvalId: created.approvalId });
    assert.equal(res.statusCode, 409, res.body);
    assert.equal(res.json().error.code, 'APPROVAL_KIND_MISMATCH');
    assert.equal((await releaseRow(seeded.releaseId)).status, 'PENDING_APPROVAL');
    assert.equal((await approvalFact(created.approvalId)).status, 'APPROVED');
    assert.equal((await approvalFact(created.approvalId)).consumed_package_release_id, null);
    assert.equal(await outboxCount(seeded.releaseId, 'releases.approved'), 0);
  });

  test('仍为 APPROVED 的新 kind 不能被通用执行消费，之后发布路径仍能消费', async () => {
    const digest = DIGEST('2');
    const seeded = await seedRelease({ digest });
    const created = await makeApproved(bindRelease(seeded.releaseId, digest));
    const execution = await pool.connect();
    try {
      await execution.query('BEGIN');
      await assert.rejects(
        consumeApproval(execution, { principalId: operator.userId, tenantIds: ['tenant-a'], auditPool: pool }, {
          approvalId: created.approvalId, actionExecutionId: 'axe.pkgrel.early',
        }),
        (error) => isApprovalError(error) && error.code === 'APPROVAL_KIND_MISMATCH',
      );
      await execution.query('ROLLBACK');
    } finally {
      execution.release();
    }
    const before = await approvalFact(created.approvalId);
    assert.equal(before.status, 'APPROVED');
    assert.equal(before.action_execution_id, null);
    assert.equal(before.consumed_at, null);
    const approved = await approveCall(seeded.releaseId, { approvalId: created.approvalId });
    assert.equal(approved.statusCode, 200, approved.body);
    assert.equal(approved.json().idempotentReplay, false);
    const after = await approvalFact(created.approvalId);
    assert.equal(after.status, 'CONSUMED');
    assert.equal(after.consumed_package_release_id, seeded.releaseId);
    assert.equal(after.action_execution_id, null);
  });

  test('创建发布 id 与 subjectRef 共用安全字符集，空格和非法字符在创建时拒绝', async () => {
    const digest = DIGEST('4');
    const seeded = await seedRelease({ digest });
    const goodId = `caller-release_${seq}`;
    assert.equal(PACKAGE_RELEASE_ID_PATTERN.test(goodId), true);
    const good = await call('/api/v1/package-releases', { body: { artifactId: seeded.artifactId, id: goodId } });
    assert.equal(good.statusCode, 200, good.body);
    assert.equal(good.json().id, goodId);
    assert.equal(good.json().status, 'PENDING_APPROVAL');
    const omitted = await call('/api/v1/package-releases', { body: { artifactId: seeded.artifactId } });
    assert.equal(omitted.statusCode, 200, omitted.body);
    assert.match(omitted.json().id, /^rel\.[0-9]+$/);
    const illegal = ['rel.bad id', 'rel.bad/id', '发布', '', ' rel.ok', 'rel.ok ', 'rel.bad\tid', 'rel.bad\nid'];
    for (const id of illegal) {
      assert.equal(PACKAGE_RELEASE_ID_PATTERN.test(id), false, JSON.stringify(id));
      const bad = await call('/api/v1/package-releases', { body: { artifactId: seeded.artifactId, id } });
      assert.equal(bad.statusCode, 400, `${JSON.stringify(id)} ${bad.body}`);
      assert.equal(bad.json().error.code, 'RELEASE_ID_INVALID');
      const stored = (await pool.query('SELECT id FROM package_release WHERE id=$1', [id])).rows;
      assert.equal(stored.length, 0, JSON.stringify(id));
    }
    for (const subjectRef of ['rel.bad id', 'rel/x', '', ' ', '发布', 'rel.bad\nid']) {
      await assert.rejects(
        makeApproved(bindRelease(subjectRef, digest), { votes: 0 }),
        (error) => isApprovalError(error) && error.code === 'APPROVAL_SUBJECT_INVALID',
        JSON.stringify(subjectRef),
      );
    }
  });

  test('新 kind 的 subjectType 必须是 PACKAGE_RELEASE', async () => {
    const digest = DIGEST('5');
    const subjectRef = `rel.subject.type.${++seq}`;
    for (const subjectType of ['USAGE_GRANT', 'PACKAGE', 'LISTING']) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await assert.rejects(createApproval(client, {
          principalId: 'u.requester', tenantIds: ['tenant-a'], requestId: 'pkgrel-subject-type', auditPool: pool,
        }, {
          kind: 'package-release-approve', tenantId: 'tenant-a', subjectType, subjectRef,
          payload: releasePayload(bindRelease(subjectRef, digest)),
        }), (error) => isApprovalError(error) && error.code === 'APPROVAL_SUBJECT_INVALID');
      } finally {
        await client.query('ROLLBACK').catch(() => {});
        client.release();
      }
    }
    const rows = (await pool.query('SELECT id FROM approvals WHERE subject_ref=$1', [subjectRef])).rows;
    assert.equal(rows.length, 0);
  });

  test('admin 批新 kind 仍要两名不同主体，通过后 activation 保持 N/A', async () => {
    const digest = DIGEST('6');
    const seeded = await seedRelease({ digest });
    const created = await makeApproved(bindRelease(seeded.releaseId, digest), { votes: 0 });
    const stored = await approvalFact(created.approvalId);
    assert.equal(stored.status, 'PENDING');
    const count = (await pool.query('SELECT required_approver_count, activation_state FROM approvals WHERE id=$1', [created.approvalId])).rows[0];
    assert.equal(count.required_approver_count, 2);
    assert.equal(count.activation_state, 'N/A');
    const adminA = user('u.admin.a', 'admin');
    const adminB = user('u.admin.b', 'admin');
    const first = await approveVote(created.approvalId, created.payloadHash, adminA);
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(first.json().status, 'PENDING');
    assert.equal(first.json().activationState, 'N/A');
    assert.equal(first.json().secondApproverRequired, true);
    assert.equal(first.json().approvalsReceived, 1);
    const again = await nonceFor(app, created.approvalId, adminA);
    assert.equal(again.statusCode, 409, again.body);
    assert.equal(again.json().error.code, 'APPROVAL_SECOND_APPROVER_REQUIRED');
    assert.equal((await approvalFact(created.approvalId)).status, 'PENDING');
    const second = await approveVote(created.approvalId, created.payloadHash, adminB);
    assert.equal(second.statusCode, 200, second.body);
    assert.equal(second.json().status, 'APPROVED');
    assert.equal(second.json().activationState, 'N/A');
    assert.equal(second.json().approvalsReceived, 2);
    const done = (await pool.query('SELECT status, activation_state, approvals_received FROM approvals WHERE id=$1', [created.approvalId])).rows[0];
    assert.equal(done.status, 'APPROVED');
    assert.equal(done.activation_state, 'N/A');
    assert.equal(done.approvals_received, 2);
    assert.equal((await releaseRow(seeded.releaseId)).status, 'PENDING_APPROVAL');
  });

  test('rbr-release-approver 不能粗读 SEC 审批，仍能决定自己的 kind', async () => {
    const digest = DIGEST('8');
    const seeded = await seedRelease({ digest });
    const created = await makeApproved(bindRelease(seeded.releaseId, digest), { votes: 0 });
    const grantClient = await pool.connect();
    let grantId;
    try {
      await grantClient.query('BEGIN');
      grantId = (await createApproval(grantClient, {
        principalId: 'u.requester', tenantIds: ['tenant-a'], requestId: 'pkgrel-read-grant', auditPool: pool,
      }, {
        kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: grantPayload({ tenantId: 'tenant-a' }),
      })).approvalId;
      await grantClient.query('COMMIT');
    } catch (error) {
      await grantClient.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      grantClient.release();
    }
    const list = await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: approverA });
    assert.equal(list.statusCode, 403, list.body);
    assert.equal(list.json().error.code, 'AUTHZ_DENIED');
    const own = await app.inject({ method: 'GET', url: `/api/v1/approvals/${created.approvalId}`, headers: approverA });
    assert.equal(own.statusCode, 403, own.body);
    const other = await app.inject({ method: 'GET', url: `/api/v1/approvals/${grantId}`, headers: approverA });
    assert.equal(other.statusCode, 403, other.body);
    const adminRead = await app.inject({ method: 'GET', url: `/api/v1/approvals/${created.approvalId}`, headers: user('u.admin.read', 'admin') });
    assert.equal(adminRead.statusCode, 200, adminRead.body);
    assert.equal(adminRead.json().kind, 'package-release-approve');
    const grantRead = await app.inject({ method: 'GET', url: `/api/v1/approvals/${grantId}`, headers: grantApproverA });
    assert.equal(grantRead.statusCode, 200, grantRead.body);
    const permitted = await app.inject({
      method: 'GET', url: `/api/v1/approvals/${created.approvalId}`,
      headers: { 'x-test-auth': JSON.stringify({ userId: 'u.release.read', roles: ['rbr-release-approver'], permissions: ['sec.approval.read'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' }) },
    });
    assert.equal(permitted.statusCode, 200, permitted.body);
    const nonce = await nonceFor(app, created.approvalId, approverA);
    assert.equal(nonce.statusCode, 200, nonce.body);
    const grantNonce = await nonceFor(app, grantId, approverA);
    assert.equal(grantNonce.statusCode, 403, grantNonce.body);
    assert.equal(grantNonce.json().error.code, 'AUTHZ_DENIED');
  });

  test('SEC 服务能创建新 kind，发布路径只消费', async () => {
    const digest = DIGEST('a');
    const releaseId = `rel.sec.producer.${++seq}`;
    const payload = releasePayload(bindRelease(releaseId, digest));
    const created = await app.inject({
      method: 'POST', url: '/api/v1/approvals',
      headers: { 'x-service': 'sec', 'x-service-tenant': 'tenant-a' },
      payload: { kind: 'package-release-approve', tenantId: 'tenant-a', subjectType: 'PACKAGE_RELEASE', subjectRef: releaseId, payload },
    });
    assert.equal(created.statusCode, 201, created.body);
    assert.equal(created.json().kind, 'package-release-approve');
    assert.equal(created.json().status, 'PENDING');
    assert.equal(created.json().activationState, 'N/A');
    const row = (await pool.query('SELECT approval_type, required_approver_count, activation_state FROM approvals WHERE id=$1', [created.json().approvalId])).rows[0];
    assert.equal(row.approval_type, 'package-release-approve');
    assert.equal(row.required_approver_count, 2);
    assert.equal(row.activation_state, 'N/A');
    for (const headers of [user('u.admin', 'admin'), { 'x-service': 'flt' }, approverA]) {
      const denied = await app.inject({
        method: 'POST', url: '/api/v1/approvals', headers,
        payload: { kind: 'package-release-approve', tenantId: 'tenant-a', subjectType: 'PACKAGE_RELEASE', subjectRef: `${releaseId}.other`, payload: releasePayload(bindRelease(`${releaseId}.x`, digest)) },
      });
      assert.equal(denied.statusCode, 403, `${JSON.stringify(headers)} ${denied.body}`);
      assert.equal(denied.json().error.code, 'AUTHZ_DENIED');
    }
  });

  test('未消费的新 kind 不能走资产消费，已消费回放要核对 approval_type', async () => {
    const digest = DIGEST('c');
    const seeded = await seedRelease({ digest });
    const pending = await makeApproved(bindRelease(seeded.releaseId, digest));
    const assetTry = await pool.connect();
    try {
      await assetTry.query('BEGIN');
      await assert.rejects(consumeApprovalForAssetRelease(assetTry, {
        principalId: operator.userId, tenantIds: ['tenant-a'], auditPool: pool,
      }, {
        approvalId: pending.approvalId, tenantId: 'tenant-a', action: 'ast.version.approve',
        resource: 'asset.pkgrel.kind', assetVersionId: 'asset.pkgrel.kind', digest,
      }), (error) => isApprovalError(error) && error.code === 'APPROVAL_KIND_MISMATCH');
      await assetTry.query('ROLLBACK');
    } finally {
      assetTry.release();
    }
    const untouched = await approvalFact(pending.approvalId);
    assert.equal(untouched.status, 'APPROVED');
    assert.equal(untouched.consumed_at, null);
    assert.equal(untouched.consumed_asset_version_id, null);
    assert.equal(untouched.consumed_package_release_id, null);

    const marked = await pool.connect();
    try {
      await marked.query('BEGIN');
      await marked.query("UPDATE approvals SET status='CONSUMED', consumed_at=now() WHERE id=$1", [pending.approvalId]);
      await assert.rejects(consumeApproval(marked, {
        principalId: operator.userId, tenantIds: ['tenant-a'], auditPool: pool,
      }, { approvalId: pending.approvalId, actionExecutionId: 'axe.pkgrel.replay.kind' }),
      (error) => isApprovalError(error) && error.code === 'APPROVAL_KIND_MISMATCH');
      await marked.query('ROLLBACK');
    } finally {
      marked.release();
    }
    assert.equal((await approvalFact(pending.approvalId)).status, 'APPROVED');

    const approved = await approveCall(seeded.releaseId, { approvalId: pending.approvalId });
    assert.equal(approved.statusCode, 200, approved.body);
    await pool.query("UPDATE approvals SET approval_type='action' WHERE id=$1", [pending.approvalId]);
    const replay = await approveCall(seeded.releaseId, { approvalId: pending.approvalId });
    assert.equal(replay.statusCode, 409, replay.body);
    assert.equal(replay.json().error.code, 'APPROVAL_KIND_MISMATCH');
    assert.equal((await releaseRow(seeded.releaseId)).status, 'APPROVED');
    assert.equal(await outboxCount(seeded.releaseId, 'releases.approved'), 1);
    const fact = await approvalFact(pending.approvalId);
    assert.equal(fact.status, 'CONSUMED');
    assert.equal(fact.consumed_package_release_id, seeded.releaseId);
  });
});
