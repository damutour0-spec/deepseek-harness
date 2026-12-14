// P0-7 前置 / task-69 交付 2：ERP 审计持久化（真实 embedded PostgreSQL + 真实迁移）。
//
// 覆盖：
//   1) migration-v56 建表/约束/索引可重复执行（expand-only、可重入）；
//   2) DB sink append 哈希链：sequence 连续、prev_chain_hash 衔接、payload_hash 与内存实现同公式；
//   3) append 幂等：同 requestId/幂等键/decisionId 重放不新增行、返回同一 event_id；
//   4) 按租户/工单查询（跨租户不串数据），整链 verify；
//   5) 写工具全链：工具门 + 写门 `authorization_decisions` 与 `erp_audit_event.decision_id`
//      通过 PDP decisionId 交叉可追溯；
//   6) 篡改检测：改动任一字段后 `verify` 指出断点（只追加链的完整性证据）。
//
// 真实性边界：ERP 数据源仍是 mock fixture（adapterMode='mock'，不是真实 ERP 验收）；
// 真实 ERP 读写联调 / 真实 DSH GUI 注册 / 容器部署 NOT RUN。
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB_DIR = fileURLToPath(new URL('../db/', import.meta.url));
const DB = 'mfg_p07_erp_audit_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p07-erp-audit-${process.pid}`);
const MIGRATION_V56 = 'migration-v56-p07-erp-audit-persistence.sql';

const {
  ERP_AUDIT_GENESIS_HASH,
  ERP_MOCK_FIXTURE_IDS,
  ERP_TOOL_ACTION,
  createDbErpAuditSink,
  createDbErpDecisionRecorder,
  createErpAdapter,
  createErpMcpServer,
  createErpMockDataSource,
  createObligationApprovalPolicy,
  createPdpErpToolAuthorizer,
  createPdpErpWriteAuthorizer,
  createRecordingErpWriteAuthorizer,
  erpAuditPayloadHash,
  verifyErpAuditChain,
} = await import('../src/integrations/erp-index.ts');

const ACTOR = { subjectId: 'u-audit-db', tenantId: 'tenant-a', kind: 'human', roles: ['kitting-operator'] };

let epg;
let pgPort;
let pool;
let sink;
let dataSource;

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

function statementsOf(file) {
  const sql = readFileSync(`${DB_DIR}${file}`, 'utf8').replace(/--[^\n]*/g, '');
  return sql.split(';').map((part) => part.trim()).filter(Boolean);
}

async function execFile(client, file) {
  await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
  for (const statement of statementsOf(file)) await client.query(statement);
}

async function applyMigrations(client) {
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) await execFile(client, file);
}

async function seedPolicy(client) {
  const rows = [
    ['kitting-operator', 'erp-tool:*', ERP_TOOL_ACTION, 'allow'],
    ['kitting-operator', 'erp.work-order:*', 'erp.update_work_order_status', 'allow'],
  ];
  for (const [subject, resource, action, effect] of rows) {
    await client.query(
      'INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,NULL,$4)',
      [subject, resource, action, effect],
    );
  }
  // task-81：写门审批默认 join legacy `approval` 表（approved + requester≠decider）。
  await client.query(
    `INSERT INTO approval (id, requester, tool, reason, status, decided_by, decided_at)
     VALUES (903, 'u-audit-db', 'erp.update_work_order_status', 'task-81 audit seed', 'approved', 'u-audit-approver', now())`,
  );
}

const auditEvent = (overrides = {}) => ({
  type: 'erp.query_work_order',
  actor: ACTOR,
  adapterMode: 'mock',
  workOrderNo: 'WO-AUDIT-001',
  outcome: 'SUCCEEDED',
  reasonCode: 'OK',
  requestId: 'audit-request-1',
  detail: { fixture: 'kitted' },
  ...overrides,
});

const countByEventId = (eventId) => pool.query(
  'SELECT COUNT(*)::int AS count FROM erp_audit_event WHERE event_id = $1',
  [eventId],
).then((result) => result.rows[0].count);

before(async () => {
  const port = await freePort();
  pgPort = port;
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  try {
    await applyMigrations(client);
    await seedPolicy(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  sink = createDbErpAuditSink(pool);
  dataSource = createErpMockDataSource();
});

after(async () => {
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows handles may linger */ }
});

test('migration-v56 可重入：建表/约束/索引重复执行不报错，既有行不丢', async () => {
  const countBefore = await pool.query('SELECT COUNT(*)::int AS count FROM erp_audit_event');
  const client = new Client({ host: 'localhost', port: pgPort, user: USER, password: PASS, database: DB });
  await client.connect();
  try {
    // 同一迁移文件重复执行两遍（expand-only 语义）。
    await execFile(client, MIGRATION_V56);
    await execFile(client, MIGRATION_V56);
  } finally {
    await client.end();
  }
  const countAfter = await pool.query('SELECT COUNT(*)::int AS count FROM erp_audit_event');
  assert.equal(countAfter.rows[0].count, countBefore.rows[0].count, '重复迁移不得清空/改写既有审计事实');
  const columns = await pool.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = 'erp_audit_event' ORDER BY ordinal_position`,
  );
  // 交付要求的关键列：event_id/sequence/tenant/type/outcome/decision_id/payload_hash/chain_hash/created_at。
  for (const column of ['event_id', 'sequence', 'tenant_id', 'event_type', 'outcome', 'decision_id',
    'payload_hash', 'prev_chain_hash', 'chain_hash', 'created_at']) {
    assert.ok(columns.rows.some((row) => row.column_name === column), `missing column ${column}`);
  }
});

test('DB sink append：哈希链延续、payloadHash 与内存实现同公式、按租户/工单可查、整链 verify 通过', async () => {
  const firstInput = auditEvent({
    requestId: 'audit-chain-1',
    decisionId: 'dec_audit_chain_1',
    policyVersion: 'pol_audit_chain',
    policyDigest: `sha256:${'a'.repeat(64)}`,
  });
  const secondInput = auditEvent({
    requestId: 'audit-chain-2',
    type: 'erp.query_work_order_materials',
    workOrderNo: 'WO-AUDIT-002',
    detail: { lineCount: 2 },
  });
  const first = await sink.append(firstInput);
  const second = await sink.append(secondInput);

  assert.match(first.eventId, /^erp_audit_[0-9a-f]{32}$/);
  assert.equal(first.sequence, 1);
  assert.equal(second.sequence, 2);

  const rows = await sink.read({ tenantId: 'tenant-a' });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].event_id, first.eventId);
  assert.equal(rows[0].prev_chain_hash, ERP_AUDIT_GENESIS_HASH);
  assert.equal(rows[1].prev_chain_hash, rows[0].chain_hash);
  assert.equal(rows[0].payload_hash, erpAuditPayloadHash(firstInput), 'DB/内存 payloadHash 必须同公式');
  assert.equal(rows[0].decision_id, 'dec_audit_chain_1');
  assert.equal(rows[0].policy_version, 'pol_audit_chain');
  assert.equal(rows[0].outcome, 'SUCCEEDED');
  assert.equal(rows[0].request_id, 'audit-chain-1');
  assert.equal(rows[0].detail.fixture, 'kitted');

  const byWorkOrder = await sink.read({ workOrderNo: 'WO-AUDIT-002' });
  assert.equal(byWorkOrder.length, 1);
  assert.equal(byWorkOrder[0].event_type, 'erp.query_work_order_materials');

  const verified = await sink.verifyChain();
  assert.deepEqual(verified, {
    chainId: 'audit-erp',
    valid: true,
    brokenAt: null,
    reason: null,
    checked: 2,
    headHash: rows[1].chain_hash,
  });
});

test('append 幂等：同 requestId 重放不新增行、返回同一 event_id/sequence；载荷不同则视为新事件', async () => {
  const event = auditEvent({ requestId: 'audit-idem-1', workOrderNo: 'WO-AUDIT-IDEM' });
  const first = await sink.append(event);
  const second = await sink.append(event);
  assert.equal(second.eventId, first.eventId);
  assert.equal(second.sequence, first.sequence);
  assert.equal(await countByEventId(first.eventId), 1, '重复 append 不得产生第二行');

  const changed = await sink.append({ ...event, detail: { fixture: 'shortage' } });
  assert.notEqual(changed.eventId, first.eventId, 'payloadHash 变化 → 新事件');
  assert.equal(changed.sequence, first.sequence + 1);
  assert.equal((await sink.verifyChain()).valid, true);
});

test('按租户隔离：tenant-b 事件不出现在 tenant-a 查询；多租户同表链仍连续可验证', async () => {
  const tenantB = await sink.append(auditEvent({
    requestId: 'audit-tenant-b-1',
    actor: { subjectId: 'u-audit-b', tenantId: 'tenant-b', kind: 'service', roles: [] },
    workOrderNo: 'WO-AUDIT-B-001',
    detail: { fixture: 'kitted' },
  }));
  assert.ok(tenantB.sequence > 0);
  const tenantA = await sink.read({ tenantId: 'tenant-a' });
  const tenantBrows = await sink.read({ tenantId: 'tenant-b' });
  assert.equal(tenantBrows.length, 1);
  assert.equal(tenantBrows[0].event_id, tenantB.eventId);
  assert.ok(tenantA.every((row) => row.tenant_id === 'tenant-a'), 'tenant-a 查询不得混入 tenant-b 行');
  assert.equal((await sink.verifyChain()).valid, true);
});

test('sink 实例隔离（模拟进程重启）：同 requestId 仍各自落行，审计不因 requestId 复用而静默吞事件', async () => {
  const event = auditEvent({ requestId: 'audit-instance-restart-1', workOrderNo: 'WO-AUDIT-RESTART' });
  const restartedSink = createDbErpAuditSink(pool);
  const first = await sink.append(event);
  const second = await restartedSink.append(event);
  assert.notEqual(first.eventId, second.eventId, '跨实例不得复用 event_id');
  assert.equal(await countByEventId(first.eventId), 1);
  assert.equal(await countByEventId(second.eventId), 1);
  const rows = await sink.read({ workOrderNo: 'WO-AUDIT-RESTART' });
  assert.equal(rows.length, 2);
  assert.equal((await sink.verifyChain()).valid, true);
});

test('写工具全链：工具门/写门决策行与 ERP 审计以 decisionId 交叉可追溯', async () => {
  const requestId = 'audit-flow-write-1';
  const authorizer = createPdpErpToolAuthorizer({ db: pool });
  const writeAuthorizer = createRecordingErpWriteAuthorizer(createPdpErpWriteAuthorizer({ db: pool }), { db: pool });
  const adapter = createErpAdapter({
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', ERP_REQUIRE_WRITE_APPROVAL: 'true', NODE_ENV: 'test' },
    nodeEnv: 'test',
    authorizer: writeAuthorizer,
    approvalPolicy: createObligationApprovalPolicy({ requireApproval: true }),
    auditSink: sink,
  });
  try {
    const server = createErpMcpServer({
      adapter,
      authorizer,
      decisions: createDbErpDecisionRecorder(pool),
    });
    const response = await server.handle(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'erp.update_work_order_status',
          arguments: {
            workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
            targetStatus: '4',
            idempotencyKey: 'audit-flow-write-key-1',
            approvalId: '903',
          },
        },
      },
      { actor: ACTOR, requestId, approvalId: '903' },
    );
    assert.equal(response.result.isError, false, JSON.stringify(response.result.structuredContent));

    const own = (await sink.read({ workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, limit: 1000 }))
      .filter((row) => row.request_id === requestId);
    assert.deepEqual(own.map((row) => row.outcome), ['ATTEMPTED', 'SUCCEEDED']);
    assert.deepEqual(own.map((row) => row.reason_code), ['WRITE_AUTHORIZED', 'STATUS_CHANGED']);
    assert.ok(own.every((row) => row.event_type === 'erp.work_order.status_change'));
    assert.ok(own.every((row) => row.adapter_mode === 'mock'));

    const decisions = (await pool.query(
      `SELECT id, action, environment, request_id FROM authorization_decisions WHERE request_id = $1`,
      [requestId],
    )).rows;
    assert.equal(decisions.length, 2, '工具门 + 写门各一行');
    const writeRow = decisions.find((row) => row.action === 'erp.update_work_order_status');
    const toolRow = decisions.find((row) => row.action === ERP_TOOL_ACTION);
    assert.ok(writeRow && toolRow);
    const pdpDecisionId = writeRow.environment.pdpDecisionId;
    assert.match(pdpDecisionId, /^dec_/, '写门 Decision 必须带 PDP decisionId');
    assert.ok(own.some((row) => row.decision_id === pdpDecisionId), 'ERP 审计必须带写门 PDP decisionId');

    const joined = await pool.query(
      `SELECT COUNT(*)::int AS count
         FROM erp_audit_event e
         JOIN authorization_decisions d ON d.environment->>'pdpDecisionId' = e.decision_id
        WHERE e.request_id = $1 AND d.request_id = $1`,
      [requestId],
    );
    assert.equal(joined.rows[0].count, 2, 'ATTEMPTED/SUCCEEDED 两条审计事件都必须可 join 到写门决策行');

    const verified = await sink.verifyChain();
    assert.equal(verified.valid, true);
  } finally {
    await adapter.close().catch(() => {});
  }
});

test('篡改检测：改动链内任一字段 → verify 在断点失败（只追加链的完整性证据）', async () => {
  const tamperSink = createDbErpAuditSink(pool, { chainId: 'audit-erp-tamper' });
  await tamperSink.append(auditEvent({ requestId: 'audit-tamper-1' }));
  await tamperSink.append(auditEvent({ requestId: 'audit-tamper-2' }));
  assert.equal((await tamperSink.verifyChain()).valid, true);

  await pool.query(
    `UPDATE erp_audit_event SET outcome = 'FAILED' WHERE chain_id = 'audit-erp-tamper' AND sequence = 1`,
  );
  const broken = await tamperSink.verifyChain();
  assert.equal(broken.valid, false);
  assert.equal(broken.brokenAt, 1);
  assert.match(broken.reason, /chain_hash does not match/);

  // 主链不受测试链影响。
  assert.equal((await verifyErpAuditChain(pool)).valid, true);
});
