// GAPC-P0-05：真实库（embedded-postgres + 全量真实迁移）上的 Grant 权威读取 / Decision 证据 /
// 撤权后新 DENY / 旧 ALLOW 不重放 / environment 路径可查询。
//
// 真实性边界：
//   - embedded-postgres（动态端口、独立数据目录、非持久）；按 `governance/db/migrations.mjs` 全量迁移；
//   - ERP MCP 工具门 + 真实 PDP + 真实 `market_grant`/`authorization_decisions` 行；
//   - 撤权用测试内 SQL 直写 `market_grant`（模拟 C 的撤权事务结果：status=REVOKED、revocation_epoch+1、
//     revision+1、revoked_at/revoked_by/revoke_reason），**B 代码自身不写 market_grant**；
//   - `runtimeActor` 为进程内夹具（服务端 RIT 会话字段的投影），**不是**真实 RIT/生产验收；
//     真实 RIT + 真实 DB 的整链验收在 ACX-B-M3 / LAB（NOT RUN）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';
import {
  GRANT_DENY_POLICY_IDS,
  grantAuthoritySnapshotDigest,
  queryGrantDecisionEvidence,
  readAuthoritativeGrant,
} from '../src/grant-authority.ts';
import { loadDecisionPolicySnapshot } from '../src/decision-policy-snapshot.ts';
import { buildPolicySnapshot } from '../src/task-definition.ts';
import { createErpMcpRuntime, createErpMockDataSource, ERP_MOCK_FIXTURE_IDS } from '../src/integrations/erp-index.ts';
import {
  P005_DRAFT_GRANT_ID,
  P005_EXPIRED_GRANT_ID,
  P005_GRANT_ID,
  P005_OTHER_TENANT_GRANT_ID,
  P005_TENANT,
  insertGrantRow,
  revokeGrantFixture,
  runtimeActorForGrant,
} from './gapc-p0-05-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapc_p0_05_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.GAPC_P0_05_PGDATA_DIR || embeddedDataDir(HERE, 'gapc-p0-05');
const TENANT = P005_TENANT;
const D = (c) => `sha256:${c.repeat(64)}`;
const ACTIVE_GRANT = P005_GRANT_ID;
const EXPIRED_GRANT = P005_EXPIRED_GRANT_ID;
const DRAFT_GRANT = P005_DRAFT_GRANT_ID;
const OTHER_TENANT_GRANT = P005_OTHER_TENANT_GRANT_ID;
const ACTOR = { subjectId: 'u.p005', tenantId: TENANT, kind: 'human', roles: ['p005-operator'] };
const TOOL = 'erp.query_work_order';

let epg;
let pool;

async function applyMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

async function decisionRows(requestId) {
  const { rows } = await pool.query(
    `SELECT id, subject, resource, action, decision, reason, tenant_id, subject_kind, request_id,
            policy_version, policy_digest,
            environment->>'grantId' AS grant_id,
            NULLIF(environment->>'revocationEpoch','')::int AS revocation_epoch,
            environment->>'grantStatus' AS grant_status,
            NULLIF(environment->>'grantRevision','')::int AS grant_revision,
            environment->>'policyId' AS policy_id,
            environment->>'pdpDecisionId' AS pdp_decision_id,
            environment
       FROM authorization_decisions WHERE request_id = $1 ORDER BY decided_at ASC, id ASC`,
    [requestId],
  );
  return rows;
}

function toolCall(runtime, name, args, context) {
  return runtime.server.handle(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    context,
  );
}

const runtimeActor = (grantId) => runtimeActorForGrant(grantId, { tenantId: TENANT });

before(async () => {
  const port = await freePort();
  epg = await bootEmbeddedPostgres({
    databaseDir: PG_DIR,
    user: USER,
    password: PASS,
    port,
    persistent: false,
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
  });
  await epg.createDatabase(DB);
  const client = epg.track(new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB }));
  await client.connect();
  await applyMigrations(client);
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     VALUES ('p005-operator', 'erp-tool:*', 'erp.tool.invoke', NULL, 'allow')`,
  );
  await insertGrantRow(client, { grant_id: ACTIVE_GRANT, revocation_epoch: 1, revision: 1 });
  await insertGrantRow(client, {
    grant_id: EXPIRED_GRANT, revocation_epoch: 4, revision: 4,
    effective_at: new Date(Date.now() - 7200_000).toISOString(),
    expires_at: new Date(Date.now() - 3600_000).toISOString(),
  });
  await insertGrantRow(client, {
    grant_id: DRAFT_GRANT, status: 'DRAFT', revocation_epoch: 0, revision: 1,
    approval_id: null, approval_payload_hash: null,
  });
  await insertGrantRow(client, {
    grant_id: OTHER_TENANT_GRANT, tenant_id: 'tenant-other', revocation_epoch: 1, revision: 1,
  });
  await client.end();
  pool = epg.track(new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 }));
}, { timeout: 180_000 });

after(async () => {
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('P0-05 不占用 v81/v82，也没有自己的迁移', async () => {
  const { migrations } = await import('../db/migrations.mjs');
  assert.ok(migrations.includes('migration-v80-task-definition.sql'), 'v80/TD-02 仍在');
  // P0-05 本卡不登记新迁移（Grant 证据走 environment 路径）。v81/v82 由后续 P0-06 登记为
  // Assignment Grant 快照/唯一键迁移；不得被 P0-05/grant-authority 专属迁移占用。
  assert.equal(migrations.filter((file) => /p0[-_]?05/i.test(file)).length, 0, 'P0-05 不新增迁移');
  assert.equal(migrations.includes('migration-v81-market-grant-authority.sql'), false, 'v81 不被 P0-05/grant-authority 占用');
  const i80 = migrations.indexOf('migration-v80-task-definition.sql');
  assert.equal(migrations[i80 + 1], 'migration-v81-runtime-assignment-grant-snapshot.sql', 'v81 属于 GAPC-P0-06');
  assert.equal(migrations[i80 + 2], 'migration-v82-runtime-assignment-grant-unique.sql', 'v82 属于 GAPC-P0-06');
});

test('Grant 权威读取（真实 market_grant）：字段/有效状态/租户隔离/只读不改行', async () => {
  const before = (await pool.query(
    'SELECT status, revocation_epoch, revision, updated_at FROM market_grant WHERE grant_id=$1 AND tenant_id=$2',
    [ACTIVE_GRANT, TENANT],
  )).rows[0];
  const snapshot = await readAuthoritativeGrant(pool, { grantId: ACTIVE_GRANT, tenantId: TENANT });
  assert.ok(snapshot);
  assert.equal(snapshot.grantId, ACTIVE_GRANT);
  assert.equal(snapshot.tenantId, TENANT);
  assert.equal(snapshot.status, 'ACTIVE');
  assert.equal(snapshot.effectiveStatus, 'ACTIVE');
  assert.equal(snapshot.active, true);
  assert.equal(snapshot.revocationEpoch, 1);
  assert.equal(snapshot.revision, 1);
  assert.equal(snapshot.releaseId, 'rel.p005');
  assert.equal(snapshot.releaseContentDigest, D('4'));
  assert.deepEqual(snapshot.subject.orgPositionIds, ['pos.p005']);
  assert.equal(snapshot.subjectDigest, D('1'));
  assert.equal(snapshot.capabilityDigest, D('5'));
  assert.deepEqual(snapshot.capabilityRefs.tools, ['tool.erp@1.0.0']);
  assert.deepEqual(snapshot.capabilityRefs.dataScopes, ['ERP-READ']);
  assert.equal(snapshot.expiresAt, new Date(snapshot.expiresAt).toISOString());
  const { digest, ...withoutDigest } = snapshot;
  assert.equal(digest, grantAuthoritySnapshotDigest(withoutDigest));

  const after = (await pool.query(
    'SELECT status, revocation_epoch, revision, updated_at FROM market_grant WHERE grant_id=$1 AND tenant_id=$2',
    [ACTIVE_GRANT, TENANT],
  )).rows[0];
  assert.deepEqual(after, before, '读取 helper 不得写 market_grant（status/epoch/revision/updated_at 不变）');

  // 过期：status 列仍 ACTIVE，但按期限已过期 → effectiveStatus=EXPIRED、active=false。
  const expired = await readAuthoritativeGrant(pool, { grantId: EXPIRED_GRANT, tenantId: TENANT });
  assert.equal(expired.status, 'ACTIVE');
  assert.equal(expired.effectiveStatus, 'EXPIRED');
  assert.equal(expired.active, false);
  assert.equal(expired.expired, true);
  // 跨租户 / 不存在 → null（不泄露另一租户存在性）。
  assert.equal(await readAuthoritativeGrant(pool, { grantId: OTHER_TENANT_GRANT, tenantId: TENANT }), null);
  assert.equal(await readAuthoritativeGrant(pool, { grantId: 'agr.p005.missing', tenantId: TENANT }), null);
});

test('ActionRegistry/PolicySnapshot 只读快照在真实库上与 TD-02 形状一致', async () => {
  const snapshot = await loadDecisionPolicySnapshot(pool);
  const td = await buildPolicySnapshot(pool, { role_package_id: 'rpkg.p005', role_id: 'role.p005', policies: {} });
  assert.deepEqual(snapshot.bPolicySnapshot, td.bPolicySnapshot);
  assert.deepEqual(snapshot.actionRegistry, td.actionRegistry);
  assert.equal(snapshot.snapshotRole, 'READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION');
  assert.ok(snapshot.bPolicySnapshot.policyIds.some((id) => id.startsWith('policy:')));
  assert.ok(snapshot.grantPolicies.policies.some((entry) => entry.policyId === GRANT_DENY_POLICY_IDS.GRANT_REVOKED));
});

test('真实受保护调用：ACTIVE → PERMIT；撤权/epoch+1 → 新 DENY；旧 ALLOW 不重放；证据按 environment 路径可查', async () => {
  const dataSource = createErpMockDataSource();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test', ERP_REQUIRE_WRITE_APPROVAL: 'true' },
    nodeEnv: 'test',
  });
  const policyRowId = (await pool.query(
    "SELECT id FROM policy WHERE subject='p005-operator' AND action='erp.tool.invoke'",
  )).rows[0].id;
  const args = { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED };
  const requestId = `p005-req-${randomUUID().slice(0, 8)}`;
  const since = new Date(Date.now() - 60_000).toISOString();

  try {
    // 1) ACTIVE Grant（epoch=1）→ 新的 PERMIT Decision，输入含 grant_id + 当前 epoch。
    const first = await toolCall(runtime, TOOL, args, {
      actor: ACTOR, requestId, runtimeActor: runtimeActor(ACTIVE_GRANT),
    });
    assert.equal(first.result.isError, false, JSON.stringify(first.result.structuredContent));
    assert.equal(dataSource.calls['erp.query_work_order'], 1);
    const firstRows = await decisionRows(requestId);
    assert.equal(firstRows.length, 1);
    const allow = firstRows[0];
    assert.equal(allow.decision, 'PERMIT');
    assert.equal(allow.reason, 'EXPLICIT_ALLOW');
    assert.equal(allow.action, 'erp.tool.invoke');
    assert.equal(allow.grant_id, ACTIVE_GRANT);
    assert.equal(allow.revocation_epoch, 1);
    assert.equal(allow.grant_status, 'ACTIVE');
    assert.equal(allow.grant_revision, 1);
    assert.equal(allow.policy_id, `policy:${policyRowId}`);
    assert.match(allow.policy_version, /^pol_[0-9a-f]{16}$/);
    assert.match(allow.policy_digest, /^sha256:[0-9a-f]{64}$/);
    assert.ok(allow.pdp_decision_id, 'Decision 证据保留 PDP 签发 id');
    assert.equal(allow.environment.runtimeActor.grantId, ACTIVE_GRANT, 'runtimeActor 与顶层 grant 证据分离且一致');

    // environment 路径查询（只读 helper）：epoch=1 命中 PERMIT。
    const epoch1 = await queryGrantDecisionEvidence(pool, {
      tenantId: TENANT, grantId: ACTIVE_GRANT, revocationEpoch: 1, since,
    });
    assert.equal(epoch1.length, 1);
    assert.equal(epoch1[0].id, allow.id);
    assert.equal(epoch1[0].decision, 'PERMIT');
    assert.equal(epoch1[0].grant_id, ACTIVE_GRANT);
    assert.equal(epoch1[0].revocation_epoch, 1);
    assert.equal(epoch1[0].policy_id, `policy:${policyRowId}`);

    // 2) C 侧撤权（测试夹具模拟）：status=REVOKED、revocation_epoch+1、revision+1。
    const revoked = await revokeGrantFixture(pool, { tenantId: TENANT, grantId: ACTIVE_GRANT, reason: 'p005 fixture revoke' });
    assert.deepEqual(revoked, { status: 'REVOKED', revocation_epoch: 2, revision: 2 });
    const revokedRow = (await pool.query(
      'SELECT status, revocation_epoch, revision FROM market_grant WHERE grant_id=$1 AND tenant_id=$2',
      [ACTIVE_GRANT, TENANT],
    )).rows[0];
    assert.deepEqual(revokedRow, { status: 'REVOKED', revocation_epoch: 2, revision: 2 });

    // 3) 同一 requestId 重放（旧 ALLOW 不被重放）→ 新 DENY，且不触达 Adapter。
    const erpAuditBefore = (await pool.query('SELECT count(*)::int AS n FROM erp_audit_event')).rows[0].n;
    const second = await toolCall(runtime, TOOL, args, {
      actor: ACTOR, requestId, runtimeActor: runtimeActor(ACTIVE_GRANT),
    });
    assert.equal(second.result.isError, true);
    const deniedPayload = second.result.structuredContent.error;
    assert.equal(deniedPayload.details.reasonCode, 'GRANT_REVOKED', JSON.stringify(deniedPayload));
    assert.equal(deniedPayload.details.policyId, 'pol.grant.revoked.stop');
    assert.equal(deniedPayload.details.grantId, ACTIVE_GRANT);
    assert.equal(deniedPayload.details.revocationEpoch, 2);
    assert.equal(dataSource.calls['erp.query_work_order'], 1, '撤权后工具未执行（Adapter 调用次数不变）');
    const erpAuditAfter = (await pool.query('SELECT count(*)::int AS n FROM erp_audit_event')).rows[0].n;
    assert.equal(erpAuditAfter, erpAuditBefore, '撤权 DENY 不产生 ERP 业务审计/结果');

    // 同一 requestId 现在有两条证据行：旧 PERMIT（epoch=1）保留不改 + 新 DENY（epoch=2）。
    const rowsAfter = await decisionRows(requestId);
    assert.equal(rowsAfter.length, 2);
    assert.equal(rowsAfter[0].id, allow.id, '旧 ALLOW 证据行保持原 id/内容');
    assert.equal(rowsAfter[0].decision, 'PERMIT');
    assert.equal(rowsAfter[0].revocation_epoch, 1);
    const deny = rowsAfter[1];
    assert.equal(deny.decision, 'DENY');
    assert.equal(deny.reason, 'GRANT_REVOKED');
    assert.equal(deny.grant_id, ACTIVE_GRANT);
    assert.equal(deny.revocation_epoch, 2);
    assert.equal(deny.grant_status, 'REVOKED');
    assert.equal(deny.grant_revision, 2);
    assert.equal(deny.policy_id, 'pol.grant.revoked.stop');
    assert.match(deny.policy_version, /^pol_/);
    assert.match(deny.policy_digest, /^sha256:/);
    assert.ok(deny.pdp_decision_id);
    assert.notEqual(deny.pdp_decision_id, allow.pdp_decision_id, '撤权后是新的 Decision（Decision ID 不同）');

    // 4) 按 environment 路径查询：epoch=1 只有 PERMIT，epoch=2 只有 DENY；不带 epoch 返回两条（新旧值可审计）。
    const ev1 = await queryGrantDecisionEvidence(pool, { tenantId: TENANT, grantId: ACTIVE_GRANT, revocationEpoch: 1, since });
    const ev2 = await queryGrantDecisionEvidence(pool, { tenantId: TENANT, grantId: ACTIVE_GRANT, revocationEpoch: 2, since });
    const evAll = await queryGrantDecisionEvidence(pool, { tenantId: TENANT, grantId: ACTIVE_GRANT, since });
    assert.deepEqual(ev1.map((row) => [row.decision, row.revocation_epoch]), [['PERMIT', 1]]);
    assert.deepEqual(ev2.map((row) => [row.decision, row.revocation_epoch]), [['DENY', 2]]);
    assert.deepEqual(evAll.map((row) => [row.decision, row.revocation_epoch]).sort(), [['DENY', 2], ['PERMIT', 1]]);
    assert.equal(evAll.every((row) => row.grant_id === ACTIVE_GRANT), true);

    // 5) B 侧未再写 market_grant：撤权后的行保持 C 事务结果（epoch=2/revision=2）。
    const finalGrant = (await pool.query(
      'SELECT status, revocation_epoch, revision FROM market_grant WHERE grant_id=$1 AND tenant_id=$2',
      [ACTIVE_GRANT, TENANT],
    )).rows[0];
    assert.deepEqual(finalGrant, { status: 'REVOKED', revocation_epoch: 2, revision: 2 });
  } finally {
    await runtime.close().catch(() => {});
  }
});

test('过期 / 非 ACTIVE / 不存在 / 跨租户 Grant → 新 DENY 且不执行工具；epoch 来自权威行', async () => {
  const dataSource = createErpMockDataSource();
  const runtime = createErpMcpRuntime({
    db: pool,
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
    nodeEnv: 'test',
  });
  const args = { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED };
  try {
    const cases = [
      [EXPIRED_GRANT, 'GRANT_EXPIRED', 'pol.grant.expired.stop', 4, 'EXPIRED'],
      [DRAFT_GRANT, 'GRANT_NOT_ACTIVE', 'pol.grant.not_active.stop', 0, 'DRAFT'],
      ['agr.p005.missing', 'GRANT_NOT_FOUND', 'pol.grant.not_found.deny', null, null],
      [OTHER_TENANT_GRANT, 'GRANT_NOT_FOUND', 'pol.grant.not_found.deny', null, null],
    ];
    for (const [grantId, reasonCode, policyId, epoch, status] of cases) {
      const requestId = `p005-neg-${grantId}-${randomUUID().slice(0, 6)}`;
      const response = await toolCall(runtime, TOOL, args, {
        actor: ACTOR, requestId, runtimeActor: runtimeActor(grantId),
      });
      assert.equal(response.result.isError, true, `${grantId} must be denied`);
      const error = response.result.structuredContent.error;
      assert.equal(error.details.reasonCode, reasonCode, `${grantId}: ${JSON.stringify(error)}`);
      assert.equal(error.details.policyId, policyId, grantId);
      assert.equal(error.details.grantId, grantId, grantId);
      assert.equal(error.details.revocationEpoch, epoch, grantId);
      const rows = await decisionRows(requestId);
      assert.equal(rows.length, 1, grantId);
      assert.equal(rows[0].decision, 'DENY', grantId);
      assert.equal(rows[0].reason, reasonCode, grantId);
      assert.equal(rows[0].policy_id, policyId, grantId);
      assert.equal(rows[0].grant_id, grantId, grantId);
      assert.equal(rows[0].revocation_epoch, epoch, grantId);
      assert.equal(rows[0].grant_status, status, grantId);
      assert.match(rows[0].policy_version, /^pol_/, grantId);
      assert.match(rows[0].policy_digest, /^sha256:/, grantId);
    }
    assert.equal(dataSource.calls['erp.query_work_order'], 0, '任何失效 Grant 均不触达 Adapter');
  } finally {
    await runtime.close().catch(() => {});
  }
});

test('PDP/Grant 不可达 → fail-closed：无执行、无新业务结果；DENY AUTHORIZATION_UNAVAILABLE 留证', async () => {
  const dataSource = createErpMockDataSource();
  // 仅让 market_grant 读取失败（模拟 Grant 存储/PDP 不可达），其余 DB 仍可用以便记录 DENY 证据。
  const failingDb = {
    query: (text, values) => (/FROM market_grant/i.test(String(text))
      ? Promise.reject(new Error('market_grant store down'))
      : pool.query(text, values)),
    connect: (...args) => pool.connect(...args),
  };
  const runtime = createErpMcpRuntime({
    db: failingDb,
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
    nodeEnv: 'test',
  });
  const requestId = `p005-pdp-down-${randomUUID().slice(0, 8)}`;
  const erpAuditBefore = (await pool.query('SELECT count(*)::int AS n FROM erp_audit_event')).rows[0].n;
  try {
    const response = await toolCall(runtime, TOOL, { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, {
      actor: ACTOR, requestId, runtimeActor: runtimeActor(ACTIVE_GRANT),
    });
    assert.equal(response.result.isError, true);
    const error = response.result.structuredContent.error;
    assert.equal(error.details.reasonCode, 'AUTHORIZATION_UNAVAILABLE', JSON.stringify(error));
    assert.equal(error.code, 'ERP_AUTHORIZATION_UNAVAILABLE');
    assert.equal(dataSource.calls['erp.query_work_order'], 0, 'PDP/Grant 不可达时不执行工具');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM erp_audit_event')).rows[0].n, erpAuditBefore);
    const rows = await decisionRows(requestId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].decision, 'DENY');
    assert.equal(rows[0].reason, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(rows[0].grant_id, ACTIVE_GRANT, '失败时仍记录声明的 grant_id 供审计');
    assert.equal(rows[0].revocation_epoch, null, '读不到权威 Grant 时不伪造 epoch');
    assert.equal(rows[0].policy_id, null);
  } finally {
    await runtime.close().catch(() => {});
  }
});
