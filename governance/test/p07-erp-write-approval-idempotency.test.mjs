// P0-7 E2E-2 加固 / task-81：ERP 写门审批强校验（join `approval` 表 + SoD）+
// 幂等持久化（`erp_write_idempotency`，跨实例/重启）+ W4/W5 语义 —— 真实 embedded PostgreSQL + 真实迁移。
//
// 覆盖：
//   1) 审批矩阵：不存在 / 非 approved / tool 不符 / 自审（SoD）/ 撤销（status != approved）/
//      decided_by 缺失 / 非法 id → `ERP_WRITE_APPROVAL_INVALID`（fail-closed，不写、审计 DENIED）；
//   2) 无 approvalId → `ERP_WRITE_APPROVAL_REQUIRED`（与 INVALID 区分）；
//   3) 无治理 DB（内存审计 sink）→ `APPROVAL_STORE_UNAVAILABLE`（默认校验器 fail-closed）；
//   4) approved + requester≠decider → 写入成功，ATTEMPTED→SUCCEEDED 审计；
//   5) W4：已是目标状态 → 成功包络 `changed=false` + `reasonCode=ALREADY_AT_TARGET_STATUS`，
//      审计 UNCHANGED，不写 ERP、不要求授权/审批；
//   6) W5：非法 target → `ERP_TARGET_STATUS_INVALID`，且有 DENIED 审计行、不写、不占幂等键；
//   7) 幂等：同键同载荷重放返回首次结果且不重复写（跨 adapter 实例，模拟重启）；
//      同键异载荷 → `ERP_IDEMPOTENCY_KEY_REUSED`（409）；失败键 → FAILED → `ERP_IDEMPOTENCY_FAILED`。
//
// 真实性边界：ERP 数据源仍是内置 mock fixture（adapterMode='mock'）；DB 为真实本地 PostgreSQL
// （embedded-postgres，非持久；跑全量迁移）。**真实 ERP 写入 / 生产库验证 NOT RUN**。
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p07_erp_write_hardening_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p07-erp-write-${process.pid}`);
const WRITE_TOOL = 'erp.update_work_order_status';

const {
  ERP_ERROR_CODES,
  ERP_MOCK_FIXTURE_IDS,
  createDbErpAuditSink,
  createErpAdapter,
  createErpMockDataSource,
  createMemoryErpAuditSink,
  createPdpErpWriteAuthorizer,
} = await import('../src/integrations/erp-index.ts');

const ACTOR = { subjectId: 'u-write-hardening', tenantId: 'tenant-a', kind: 'human', roles: ['kitting-operator'] };
const WORK_ORDER = ERP_MOCK_FIXTURE_IDS.KITTED; // mock fixture status = '2'
const APPROVED_ID = '900010';
const IDEM_APPROVAL_ID = '900011';
const FAIL_APPROVAL_ID = '900012';
const RETRY_APPROVAL_ID = '900013';

let epg;
let pool;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function applyMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

/** 写门 PDP allow（真实 pool；工具门不在本测试范围）。 */
async function seedPolicy(client) {
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     VALUES ('kitting-operator', 'erp.work-order:*', $1, NULL, 'allow')`,
    [WRITE_TOOL],
  );
}

/** legacy `approval` 表种子（task-81 审批矩阵）。 */
async function seedApprovals(client) {
  const rows = [
    // 不存在：900001（不插入）
    { id: 900002, requester: 'u-requester', tool: WRITE_TOOL, status: 'pending', decidedBy: null },
    { id: 900003, requester: 'u-requester', tool: 'erp.query_work_order', status: 'approved', decidedBy: 'u-approver' },
    { id: 900004, requester: 'u-self', tool: WRITE_TOOL, status: 'approved', decidedBy: 'u-self' },
    { id: 900005, requester: 'u-requester', tool: WRITE_TOOL, status: 'revoked', decidedBy: 'u-approver' },
    { id: 900006, requester: 'u-requester', tool: WRITE_TOOL, status: 'approved', decidedBy: null },
    { id: Number(APPROVED_ID), requester: 'u-requester', tool: WRITE_TOOL, status: 'approved', decidedBy: 'u-approver' },
    { id: Number(IDEM_APPROVAL_ID), requester: 'u-requester', tool: WRITE_TOOL, status: 'approved', decidedBy: 'u-approver' },
    { id: Number(FAIL_APPROVAL_ID), requester: 'u-requester', tool: WRITE_TOOL, status: 'approved', decidedBy: 'u-approver' },
    { id: Number(RETRY_APPROVAL_ID), requester: 'u-requester', tool: WRITE_TOOL, status: 'approved', decidedBy: 'u-approver' },
  ];
  for (const row of rows) {
    await client.query(
      `INSERT INTO approval (id, requester, tool, reason, status, decided_by, decided_at)
       VALUES ($1,$2,$3,'task-81 approval matrix seed',$4,$5,$6)`,
      [row.id, row.requester, row.tool, row.status, row.decidedBy, row.status === 'approved' ? new Date() : null],
    );
  }
}

before(async () => {
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  try {
    await applyMigrations(client);
    await seedPolicy(client);
    await seedApprovals(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
});

after(async () => {
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

/* ==================== 夹具 ==================== */

/**
 * 生产同构装配：默认审批策略（无注入校验器）+ DB 审计 sink。
 * 写服务从 DB sink 的 `db` 复用同一 pool 做 `approval` 校验与 `erp_write_idempotency` 持久化。
 */
function makeAdapter({ auditSink, requireApproval = true } = {}) {
  const dataSource = createErpMockDataSource();
  const adapter = createErpAdapter({
    dataSource,
    authorizer: createPdpErpWriteAuthorizer({ db: pool }),
    settings: { requireWriteApproval: requireApproval },
    auditSink: auditSink ?? createDbErpAuditSink(pool),
    env: { ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
    nodeEnv: 'test',
  });
  return { adapter, dataSource };
}

function write(adapter, {
  approvalId,
  idempotencyKey,
  targetStatus = '4',
  reason,
  requestId,
  actor = ACTOR,
  workOrderNo = WORK_ORDER,
} = {}) {
  const args = { workOrderNo, targetStatus, idempotencyKey };
  if (reason !== undefined) args.reason = reason;
  if (approvalId !== undefined && approvalId !== null) args.approvalId = approvalId;
  return adapter.callTool(WRITE_TOOL, args, {
    actor,
    requestId,
    approvalId: approvalId ?? null,
  });
}

const errorOf = (result) => result.structuredContent.error;
const auditRows = (requestId) => pool.query(
  `SELECT event_type, outcome, reason_code, work_order_no, idempotency_key, detail
     FROM erp_audit_event WHERE request_id = $1 ORDER BY sequence`,
  [requestId],
).then((result) => result.rows);

const idempotencyRow = (key) => pool.query(
  `SELECT idempotency_key, tenant_id, work_order_no, target_status, payload_hash, state, result_json, error_code
     FROM erp_write_idempotency WHERE idempotency_key = $1`,
  [key],
).then((result) => result.rows[0] ?? null);

/* ==================== 1) 审批矩阵 ==================== */

test('审批矩阵：不存在 / 非 approved / tool 不符 / 自审 / 撤销 / decider 缺失 / 非法 id → ERP_WRITE_APPROVAL_INVALID，不写且审计 DENIED', async () => {
  const { adapter, dataSource } = makeAdapter();
  const cases = [
    { approvalId: '900001', reasonCode: 'APPROVAL_NOT_FOUND' },
    { approvalId: '900002', reasonCode: 'APPROVAL_NOT_APPROVED', status: 'pending' },
    { approvalId: '900003', reasonCode: 'APPROVAL_TOOL_MISMATCH' },
    { approvalId: '900004', reasonCode: 'APPROVAL_SOD_VIOLATION' },
    { approvalId: '900005', reasonCode: 'APPROVAL_NOT_APPROVED', status: 'revoked' },
    { approvalId: '900006', reasonCode: 'APPROVAL_DECIDER_MISSING' },
    { approvalId: 'not-a-number', reasonCode: 'APPROVAL_NOT_FOUND' },
  ];
  for (const [index, item] of cases.entries()) {
    const requestId = `approval-matrix-${index}`;
    const idempotencyKey = `approval-matrix-key-${index}`;
    const result = await write(adapter, { approvalId: item.approvalId, idempotencyKey, requestId });
    assert.equal(result.isError, true, `${item.reasonCode}: must be rejected`);
    const error = errorOf(result);
    assert.equal(error.code, ERP_ERROR_CODES.WRITE_APPROVAL_INVALID, `${item.reasonCode}: code`);
    assert.equal(error.status, 403);
    assert.equal(error.details.reasonCode, item.reasonCode, `${item.reasonCode}: stable reason`);
    assert.equal(error.details.approvalId, item.approvalId);
    if (item.status) assert.equal(error.details.status, item.status);

    assert.equal(dataSource.writes, 0, `${item.reasonCode}: no ERP write`);
    assert.equal(dataSource.statusOf(WORK_ORDER), '2', `${item.reasonCode}: status unchanged`);

    const rows = await auditRows(requestId);
    assert.equal(rows.length, 1, `${item.reasonCode}: exactly one audit row`);
    assert.equal(rows[0].outcome, 'DENIED');
    assert.equal(rows[0].reason_code, ERP_ERROR_CODES.WRITE_APPROVAL_INVALID);
    assert.equal(rows[0].work_order_no, WORK_ORDER);

    // 未尝试写的拒绝 → 幂等键释放（允许修正后同键重试）。
    assert.equal(await idempotencyRow(idempotencyKey), null, `${item.reasonCode}: idempotency key released`);
  }
});

test('无 approvalId → ERP_WRITE_APPROVAL_REQUIRED（与 INVALID 区分），不写、不占幂等键', async () => {
  const { adapter, dataSource } = makeAdapter();
  const requestId = 'approval-missing-1';
  const result = await write(adapter, { idempotencyKey: 'approval-missing-key-1', requestId });
  assert.equal(result.isError, true);
  assert.equal(errorOf(result).code, ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED);
  assert.equal(errorOf(result).details.reasonCode, 'APPROVAL_REQUIRED');
  assert.equal(dataSource.writes, 0);
  const rows = await auditRows(requestId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].outcome, 'DENIED');
  assert.equal(rows[0].reason_code, ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED);
  assert.equal(await idempotencyRow('approval-missing-key-1'), null);
});

test('无治理 DB（内存审计 sink）→ 默认审批校验 fail-closed（APPROVAL_STORE_UNAVAILABLE），不写', async () => {
  const memorySink = createMemoryErpAuditSink();
  const { adapter, dataSource } = makeAdapter({ auditSink: memorySink });
  const result = await write(adapter, { approvalId: APPROVED_ID, idempotencyKey: 'no-approval-db-1', requestId: 'no-approval-db-1' });
  assert.equal(result.isError, true);
  assert.equal(errorOf(result).code, ERP_ERROR_CODES.WRITE_APPROVAL_INVALID);
  assert.equal(errorOf(result).details.reasonCode, 'APPROVAL_STORE_UNAVAILABLE');
  assert.equal(dataSource.writes, 0);
  const events = memorySink.list();
  const denial = events.find((event) => event.safeReasonCode === ERP_ERROR_CODES.WRITE_APPROVAL_INVALID);
  assert.ok(denial, 'approval denial must be audited');
  assert.equal(denial.outcome, 'DENY');
});

/* ==================== 2) 通过审批 → 写成功 + W4/W5 ==================== */

test('approved 且 requester≠decider → 写成功（changed=true），审计 ATTEMPTED→SUCCEEDED，幂等行 SUCCEEDED', async () => {
  const { adapter, dataSource } = makeAdapter();
  const requestId = 'approved-write-1';
  const result = await write(adapter, { approvalId: APPROVED_ID, idempotencyKey: 'approved-write-key-1', requestId });
  assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
  const body = result.structuredContent;
  assert.equal(body.changed, true);
  assert.equal(body.reasonCode, 'STATUS_CHANGED');
  assert.equal(body.fromStatus, '2');
  assert.equal(body.toStatus, '4');
  assert.equal(dataSource.writes, 1);
  assert.equal(dataSource.statusOf(WORK_ORDER), '4');

  const rows = await auditRows(requestId);
  assert.deepEqual(rows.map((row) => row.outcome), ['ATTEMPTED', 'SUCCEEDED']);
  assert.ok(rows.every((row) => row.event_type === 'erp.work_order.status_change'));

  const record = await idempotencyRow('approved-write-key-1');
  assert.equal(record.state, 'SUCCEEDED');
  assert.match(record.payload_hash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(record.result_json.changed, true);
  assert.equal(record.result_json.reasonCode, 'STATUS_CHANGED');
});

test('W4 已是目标状态：成功包络 changed=false + reasonCode=ALREADY_AT_TARGET_STATUS；审计 UNCHANGED；不写、不要求审批/授权', async () => {
  const { adapter, dataSource } = makeAdapter();
  const first = await write(adapter, { approvalId: APPROVED_ID, idempotencyKey: 'w4-first-key', requestId: 'w4-first' });
  assert.equal(first.isError, false);
  assert.equal(first.structuredContent.changed, true);
  assert.equal(dataSource.writes, 1);

  // 第二次故意不带 approvalId：unchanged 短路在写门授权/审批之前（语义见契约 §4.5/§6.3）。
  const unchanged = await write(adapter, { idempotencyKey: 'w4-second-key', requestId: 'w4-second' });
  assert.equal(unchanged.isError, false, JSON.stringify(unchanged.structuredContent));
  const body = unchanged.structuredContent;
  assert.equal(body.changed, false);
  assert.equal(body.reasonCode, 'ALREADY_AT_TARGET_STATUS');
  assert.equal(body.fromStatus, '4');
  assert.equal(body.toStatus, '4');
  assert.equal(body.decision, null);
  assert.equal(body.replayed, false);
  assert.equal(body.auditEventIds.length, 1);
  assert.equal(dataSource.writes, 1, 'unchanged must not write ERP');

  const rows = await auditRows('w4-second');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].outcome, 'UNCHANGED');
  assert.equal(rows[0].reason_code, 'ALREADY_AT_TARGET_STATUS');

  // 该 unchanged 结果也进入持久化幂等表（同键重放返回 changed=false）。
  const record = await idempotencyRow('w4-second-key');
  assert.equal(record.state, 'SUCCEEDED');
  assert.equal(record.result_json.reasonCode, 'ALREADY_AT_TARGET_STATUS');
});

test('W5 非法 target：ERP_TARGET_STATUS_INVALID + DENIED 审计行（此前无审计），不写、不占幂等键', async () => {
  const { adapter, dataSource } = makeAdapter();
  const requestId = 'w5-invalid-target-1';
  const result = await write(adapter, {
    approvalId: APPROVED_ID,
    idempotencyKey: 'w5-invalid-target-key-1',
    targetStatus: '5',
    requestId,
  });
  assert.equal(result.isError, true);
  assert.equal(errorOf(result).code, ERP_ERROR_CODES.TARGET_STATUS_INVALID);
  assert.equal(errorOf(result).status, 422);
  assert.equal(dataSource.writes, 0);
  assert.equal(dataSource.statusOf(WORK_ORDER), '2');

  const rows = await auditRows(requestId);
  assert.equal(rows.length, 1, 'invalid target must be audited (previously no row)');
  assert.equal(rows[0].outcome, 'DENIED');
  assert.equal(rows[0].reason_code, ERP_ERROR_CODES.TARGET_STATUS_INVALID);
  assert.equal(rows[0].detail.validation, 'targetStatus');
  assert.equal(rows[0].detail.targetStatus, '5');
  assert.equal(await idempotencyRow('w5-invalid-target-key-1'), null);
});

/* ==================== 3) 幂等持久化 ==================== */

test('幂等跨实例（模拟重启）：同键同载荷重放返回首次结果、不重复写；异载荷 409；DB 行可查', async () => {
  const first = makeAdapter();
  const created = await write(first.adapter, {
    approvalId: IDEM_APPROVAL_ID,
    idempotencyKey: 'idem-persist-1',
    requestId: 'idem-persist-first',
  });
  assert.equal(created.isError, false, JSON.stringify(created.structuredContent));
  assert.equal(created.structuredContent.changed, true);
  assert.equal(created.structuredContent.replayed, false);
  assert.equal(first.dataSource.writes, 1);

  // 新实例（新 dataSource / 新 DB sink / 新内存默认 store）：仍从 DB 命中同一幂等事实。
  const second = makeAdapter();
  const replay = await write(second.adapter, {
    approvalId: IDEM_APPROVAL_ID,
    idempotencyKey: 'idem-persist-1',
    requestId: 'idem-persist-replay',
  });
  assert.equal(replay.isError, false, JSON.stringify(replay.structuredContent));
  const replayBody = replay.structuredContent;
  assert.equal(replayBody.changed, true, 'replay returns the original outcome');
  assert.equal(replayBody.replayed, true);
  assert.equal(replayBody.reasonCode, 'STATUS_CHANGED');
  assert.equal(replayBody.auditEventIds.length, 0);
  assert.equal(second.dataSource.writes, 0, 'replay must not write ERP again');
  assert.equal(await auditRows('idem-persist-replay').then((rows) => rows.length), 0, 'replay must not re-audit');

  const reused = await write(second.adapter, {
    approvalId: IDEM_APPROVAL_ID,
    idempotencyKey: 'idem-persist-1',
    reason: 'different reason => different payload',
    requestId: 'idem-persist-reused',
  });
  assert.equal(reused.isError, true);
  assert.equal(errorOf(reused).code, ERP_ERROR_CODES.IDEMPOTENCY_KEY_REUSED);
  assert.equal(errorOf(reused).status, 409);
  assert.equal(second.dataSource.writes, 0);

  const record = await idempotencyRow('idem-persist-1');
  assert.equal(record.tenant_id, ACTOR.tenantId);
  assert.equal(record.work_order_no, WORK_ORDER);
  assert.equal(record.target_status, '4');
  assert.equal(record.state, 'SUCCEEDED');
  assert.equal(record.error_code, null);
  assert.match(record.payload_hash, /^sha256:[0-9a-f]{64}$/);
});

test('幂等失败键：写失败 → DB 行 FAILED；同键重试 IDEMPOTENCY_FAILED（不重复写）；换新键可重试', async () => {
  const failedAdapter = makeAdapter();
  failedAdapter.dataSource.injectFailure(WRITE_TOOL, 'write_failed');
  const failed = await write(failedAdapter.adapter, {
    approvalId: FAIL_APPROVAL_ID,
    idempotencyKey: 'idem-fail-1',
    requestId: 'idem-fail-1',
  });
  assert.equal(failed.isError, true);
  assert.equal(errorOf(failed).code, ERP_ERROR_CODES.WRITE_FAILED);
  assert.equal(failedAdapter.dataSource.writes, 0);
  assert.equal(failedAdapter.dataSource.statusOf(WORK_ORDER), '2');

  const record = await idempotencyRow('idem-fail-1');
  assert.equal(record.state, 'FAILED');
  assert.equal(record.error_code, ERP_ERROR_CODES.WRITE_FAILED);

  const replay = await write(failedAdapter.adapter, {
    approvalId: FAIL_APPROVAL_ID,
    idempotencyKey: 'idem-fail-1',
    requestId: 'idem-fail-replay',
  });
  assert.equal(replay.isError, true);
  assert.equal(errorOf(replay).code, ERP_ERROR_CODES.IDEMPOTENCY_FAILED);
  assert.equal(errorOf(replay).details.previousErrorCode, ERP_ERROR_CODES.WRITE_FAILED);
  assert.equal(failedAdapter.dataSource.writes, 0);

  // 对账后换新键（新实例）→ 允许重试并成功。
  const retryAdapter = makeAdapter();
  const retried = await write(retryAdapter.adapter, {
    approvalId: RETRY_APPROVAL_ID,
    idempotencyKey: 'idem-fail-2',
    requestId: 'idem-fail-retry',
  });
  assert.equal(retried.isError, false, JSON.stringify(retried.structuredContent));
  assert.equal(retried.structuredContent.changed, true);
  assert.equal(retryAdapter.dataSource.writes, 1);
});
