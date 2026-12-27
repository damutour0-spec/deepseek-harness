// P0-7 前置 / task-68 交付 2：ERP MCP 决策「真落库」——真实 Postgres + 真实 PDP + 真实迁移。
//
// 覆盖：
//   1) 读工具 allow/deny → `authorization_decisions` 行（PERMIT / DENY，resource=`erp-tool:<tool>`）；
//   2) 写工具 → 工具门 + 写门两行（同一 request_id；写门 resource=`erp.work-order:<no>`），
//      写门 `environment.pdpDecisionId` 与 ERP 审计事件的 decisionId 交叉可追溯；
//   3) 内容寻址 id + `ON CONFLICT (id) DO NOTHING`：真库上同请求重放不新增行（`inserted=false`）；
//   4) stdio 真入口 + 真 DATABASE_URL：MCP 客户端可发现 5 工具并调用读工具，
//      决策行以 MCP stdio request_id（`mcp-stdio:<n>`）落库 —— DSH 侧 MCP 发现/调用的协议级证据。
//
// 真实性边界：ERP 仍是 mock fixture（输出 adapterMode='mock'，不是真实 ERP 验收）；
// 真实 ERP 联调 / 真实 DSH GUI 内 MCP 注册 NOT RUN。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOVERNANCE_DIR = join(HERE, '..');
const STDIO_ENTRY = join(GOVERNANCE_DIR, 'src/integrations/erp-mcp-stdio.ts');
const DB = 'mfg_p07_erp_mcp_decisions_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p07-erp-mcp-${process.pid}`);

const {
  ERP_ERROR_CODES,
  ERP_MCP_PROTOCOL_VERSION,
  ERP_MOCK_FIXTURE_IDS,
  ERP_TOOL_ACTION,
  createErpMcpRuntime,
  createErpMockDataSource,
  erpDecisionIdOf,
  erpToolResource,
  erpWorkOrderResource,
  recordErpDecision,
  verifyErpAuditChain,
} = await import('../src/integrations/erp-index.ts');

const ACTOR = { subjectId: 'u-mcp-db', tenantId: 'tenant-a', kind: 'human', roles: ['kitting-operator'] };

// M4-B2：服务端派生 RIT actor 六字段夹具（字段形状冻结）。本文件直接注入 `server.handle` context，
// 等价于 HTTP 传输从已验签 RIT/SessionManifest 派生 `authorization.runtimeActor` 后传入；
// 非真实 RIT 签发（凭据/签发链路见 p17-rit-pep.test.mjs）。grantId 置 null：写门/工具门 PDP
// 带 grantId 时会读取权威 `market_grant` 行（本夹具未种 grant）；grantId 透传由 p07-erp-mcp-transport
// 的写门记录单测覆盖。
const RUNTIME_ACTOR = Object.freeze({
  runtimeIdentity: 'runtime:node:node-m4b2',
  tenantId: 'tenant-a',
  sessionId: 'ses.m4b2',
  taskId: 'run.m4b2',
  grantId: null,
  delegatedBy: 'u.m4b2.owner',
});

let epg;
let pool;
let runtime;
let dataSource;
let databaseUrl;



async function applyMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

async function seedPolicy(client) {
  const rows = [
    // 工具门：读+写工具都要求显式 allow。
    ['kitting-operator', 'erp-tool:*', ERP_TOOL_ACTION, 'allow'],
    // 写门：既有 task-67 写授权（工单资源）。
    ['kitting-operator', 'erp.work-order:*', 'erp.update_work_order_status', 'allow'],
    // 显式 deny（deny 优先）。
    ['blocked-operator', 'erp-tool:*', ERP_TOOL_ACTION, 'deny'],
  ];
  for (const [subject, resource, action, effect] of rows) {
    await client.query(
      'INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,$3,NULL,$4)',
      [subject, resource, action, effect],
    );
  }
}

/**
 * task-81：写门审批默认 join legacy `approval` 表（status/tool/SoD）。
 * 种子：id=901 已批准（requester≠decider）；id=902 自审（应被 SoD 拒绝）。
 */
async function seedApprovals(client) {
  await client.query(
    `INSERT INTO approval (id, requester, tool, reason, status, decided_by, decided_at)
     VALUES (901, 'u-mcp-db', 'erp.update_work_order_status', 'task-81 seed', 'approved', 'u-mcp-approver', now())`,
  );
  await client.query(
    `INSERT INTO approval (id, requester, tool, reason, status, decided_by, decided_at)
     VALUES (902, 'u-mcp-db', 'erp.update_work_order_status', 'task-81 self-approval seed', 'approved', 'u-mcp-db', now())`,
  );
}

const decisionRows = (requestId) => pool.query(
  `SELECT id, subject, resource, action, decision, reason, tenant_id, subject_kind, request_id,
          policy_version, policy_digest, environment, obligations
     FROM authorization_decisions WHERE request_id = $1 ORDER BY action`,
  [requestId],
).then((result) => result.rows);

function toolCall(name, args, context) {
  return runtime.server.handle(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    context,
  );
}

before(async () => {
  let port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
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
  databaseUrl = `postgres://${USER}:${PASS}@localhost:${port}/${DB}`;
  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  dataSource = createErpMockDataSource();
  runtime = createErpMcpRuntime({
    db: pool,
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', ERP_REQUIRE_WRITE_APPROVAL: 'true', NODE_ENV: 'test' },
    nodeEnv: 'test',
  });
});

after(async () => {
  await runtime?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('读工具 allow → authorization_decisions 真库行（PERMIT；tenant/subject/action/reason/policy/requestId）', async () => {
  const requestId = 'db-request-read-allow';
  const result = await toolCall('erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { actor: ACTOR, requestId });
  assert.equal(result.result.isError, false, JSON.stringify(result.result.structuredContent));
  assert.equal(result.result.structuredContent.adapterMode, 'mock');

  const rows = await decisionRows(requestId);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.match(row.id, /^ad_erp_[0-9a-f]{32}$/);
  assert.equal(row.subject, 'u-mcp-db');
  assert.equal(row.tenant_id, 'tenant-a');
  assert.equal(row.subject_kind, 'human');
  assert.equal(row.resource, erpToolResource('erp.query_work_order'));
  assert.equal(row.action, ERP_TOOL_ACTION);
  assert.equal(row.decision, 'PERMIT');
  assert.equal(row.reason, 'EXPLICIT_ALLOW');
  assert.match(row.policy_version, /^pol_[0-9a-f]{16}$/);
  assert.match(row.policy_digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(row.environment.toolName, 'erp.query_work_order');
  assert.equal(row.environment.toolKind, 'read');
  assert.equal(row.environment.adapterMode, 'mock');
  assert.equal(row.environment.source, 'p07.erp.mcp');
});

test('读工具 deny（显式 deny 优先）→ DENY 行；不触达 Adapter', async () => {
  const requestId = 'db-request-read-deny';
  const actor = { ...ACTOR, subjectId: 'u-blocked', roles: ['blocked-operator'] };
  const result = await toolCall('erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { actor, requestId });
  assert.equal(result.result.isError, true);
  assert.equal(result.result.structuredContent.error.code, ERP_ERROR_CODES.TOOL_DENIED);
  const rows = await decisionRows(requestId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].decision, 'DENY');
  assert.equal(rows[0].reason, 'EXPLICIT_DENY');
  assert.equal(rows[0].tenant_id, 'tenant-a');
});

test('F-03 读/计算工具审计 decision_id 可 join 工具门决策行（4 工具各 join=1）', async () => {
  const cases = [
    {
      name: 'erp.query_work_order',
      args: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED },
      requestId: 'db-request-join-work-order',
    },
    {
      name: 'erp.query_work_order_materials',
      args: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED },
      requestId: 'db-request-join-materials',
    },
    {
      name: 'erp.query_inventory_availability',
      args: { materialCodes: ['M-1001'] },
      requestId: 'db-request-join-inventory',
    },
    {
      name: 'eaagp.check_kitting',
      args: {
        workOrderNo: 'WO-JOIN-001',
        lines: [{ materialCode: 'M-1001', requiredQty: 10 }],
        availability: [{ materialCode: 'M-1001', availableQty: 100 }],
      },
      requestId: 'db-request-join-kitting',
    },
  ];

  for (const item of cases) {
    const result = await toolCall(item.name, item.args, { actor: ACTOR, requestId: item.requestId });
    assert.equal(result.result.isError, false, `${item.name}: ${JSON.stringify(result.result.structuredContent)}`);

    const decisions = await decisionRows(item.requestId);
    assert.equal(decisions.length, 1, `${item.name} 应有且仅有一条工具门决策行`);
    const pdpDecisionId = decisions[0].environment.pdpDecisionId;
    assert.match(pdpDecisionId, /^dec_/, `${item.name} 工具门决策必须带 PDP decisionId`);

    const auditRows = (await pool.query(
      `SELECT event_type, decision_id FROM erp_audit_event WHERE request_id = $1`,
      [item.requestId],
    )).rows;
    assert.equal(auditRows.length, 1, `${item.name} 应落一条 ERP 审计事件`);
    assert.equal(auditRows[0].decision_id, pdpDecisionId, `${item.name} 审计 decision_id 必须来自工具门 Decision`);

    // 契约 §6.5/§14.4 的 join：erp_audit_event.decision_id ↔ authorization_decisions.environment.pdpDecisionId。
    const joined = await pool.query(
      `SELECT COUNT(*)::int AS count
         FROM erp_audit_event e
         JOIN authorization_decisions d ON d.environment->>'pdpDecisionId' = e.decision_id
        WHERE e.request_id = $1 AND d.request_id = $1`,
      [item.requestId],
    );
    assert.equal(joined.rows[0].count, 1, `${item.name} join 必须恰好 1 行`);
  }

  assert.equal((await verifyErpAuditChain(pool)).valid, true);
});

test('写工具 allow → 工具门 + 写门两行 PERMIT（真库），写门 decisionId 与 ERP 审计事件一致', async () => {
  const requestId = 'db-request-write-allow';
  const result = await toolCall('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
    targetStatus: '4',
    idempotencyKey: 'db-write-allow-1',
    approvalId: '901',
  }, { actor: ACTOR, requestId });
  assert.equal(result.result.isError, false, JSON.stringify(result.result.structuredContent));
  assert.equal(result.result.structuredContent.changed, true);
  assert.equal(dataSource.writes, 1);

  const rows = await decisionRows(requestId);
  assert.equal(rows.length, 2);
  const toolRow = rows.find((row) => row.action === ERP_TOOL_ACTION);
  const writeRow = rows.find((row) => row.action === 'erp.update_work_order_status');
  assert.ok(toolRow && writeRow);
  assert.equal(toolRow.resource, erpToolResource('erp.update_work_order_status'));
  assert.equal(writeRow.resource, erpWorkOrderResource(ERP_MOCK_FIXTURE_IDS.KITTED));
  assert.equal(writeRow.decision, 'PERMIT');
  assert.equal(writeRow.environment.decisionSource, 'write');
  assert.equal(writeRow.environment.workOrderNo, ERP_MOCK_FIXTURE_IDS.KITTED);
  // M4-B2 legacy/无 RIT 路径：工具门与写门两行都保持 null（既有 null 语义，不伪造 runtimeActor/代办），
  // 且写门顶层 sessionId/taskRunId 与工具门一致为 null。
  for (const row of [toolRow, writeRow]) {
    assert.equal(row.environment.runtimeActor, null);
    assert.equal(row.environment.sessionId, null);
    assert.equal(row.environment.taskRunId, null);
  }

  // task-69：runtime（真 Pool）默认把 ERP 审计写入 `erp_audit_event`（哈希链 + 幂等）。
  const auditRows = (await pool.query(
    `SELECT event_type, outcome, decision_id, work_order_no,
            runtime_identity, session_id, task_id, grant_id, delegated_by
       FROM erp_audit_event WHERE request_id = $1 ORDER BY sequence`,
    [requestId],
  )).rows;
  const accepted = auditRows.find((row) => row.event_type === 'erp.work_order.status_change' && row.outcome === 'ATTEMPTED');
  assert.ok(accepted, 'write intent must be audited in erp_audit_event');
  assert.equal(accepted.work_order_no, ERP_MOCK_FIXTURE_IDS.KITTED);
  assert.equal(accepted.decision_id, writeRow.environment.pdpDecisionId);
  assert.ok(
    auditRows.every((row) => row.runtime_identity === null && row.session_id === null && row.task_id === null
      && row.grant_id === null && row.delegated_by === null),
    'legacy 写审计六字段扩展列保持 null',
  );
  assert.equal((await verifyErpAuditChain(pool)).valid, true);
});

test('写工具审批缺失：两行 PERMIT 决策已落库，ERP_WRITE_APPROVAL_REQUIRED，不写 ERP', async () => {
  const requestId = 'db-request-write-no-approval';
  const beforeWrites = dataSource.writes;
  const result = await toolCall('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.SHORTAGE,
    targetStatus: '4',
    idempotencyKey: 'db-write-no-approval-1',
  }, { actor: ACTOR, requestId });
  assert.equal(result.result.isError, true);
  assert.equal(result.result.structuredContent.error.code, ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED);
  assert.equal(dataSource.writes, beforeWrites);
  const rows = await decisionRows(requestId);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.decision), ['PERMIT', 'PERMIT']);
});

test('M4-B2 写工具 + 服务端 runtimeActor：写门行六字段/sessionId/taskRunId 与工具门行、erp_audit_event 一致，审计仍 join 写门行', async () => {
  const requestId = 'db-request-write-runtime-actor';
  const forgedArgs = {
    sessionId: 'ses.client-forged',
    taskId: 'run.client-forged',
    grantId: 'grant.client-forged',
    delegatedBy: 'u.client-forged',
  };
  const result = await toolCall('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.SHORTAGE,
    targetStatus: '4',
    idempotencyKey: 'db-write-runtime-actor-1',
    approvalId: '901',
    // 客户端自报字段不得进入任何决策/审计；runtimeActor 只取服务端 context 传入值。
    ...forgedArgs,
  }, { actor: ACTOR, requestId, runtimeActor: RUNTIME_ACTOR });
  assert.equal(result.result.isError, false, JSON.stringify(result.result.structuredContent));

  const rows = await decisionRows(requestId);
  assert.equal(rows.length, 2);
  const toolRow = rows.find((row) => row.action === ERP_TOOL_ACTION);
  const writeRow = rows.find((row) => row.action === 'erp.update_work_order_status');
  assert.ok(toolRow && writeRow, '工具门与写门决策行都必须落库');
  assert.notEqual(writeRow.id, toolRow.id);
  assert.notEqual(writeRow.environment.pdpDecisionId, toolRow.environment.pdpDecisionId);

  // 六字段（含顶层投影 sessionId/taskRunId）在写门行、工具门行完全一致，且等于服务端传入值。
  for (const row of [toolRow, writeRow]) {
    assert.deepEqual(row.environment.runtimeActor, RUNTIME_ACTOR);
    assert.equal(row.environment.sessionId, RUNTIME_ACTOR.sessionId);
    assert.equal(row.environment.taskRunId, RUNTIME_ACTOR.taskId);
  }
  for (const [key, value] of Object.entries(forgedArgs)) {
    assert.equal(JSON.stringify({ tool: toolRow.environment, write: writeRow.environment }).includes(value), false,
      `客户端自报 ${key} 不得进入决策 environment`);
  }

  // erp_audit_event 扩展列与两份决策同源一致（grantId/delegatedBy 均来自 runtimeActor；delegatedBy 仅服务端派生）。
  const auditRows = (await pool.query(
    `SELECT event_type, outcome, decision_id, runtime_identity, session_id, task_id, grant_id, delegated_by
       FROM erp_audit_event WHERE request_id = $1 ORDER BY sequence`,
    [requestId],
  )).rows;
  assert.equal(auditRows.length, 2, 'ATTEMPTED + SUCCEEDED');
  for (const audit of auditRows) {
    assert.equal(audit.runtime_identity, RUNTIME_ACTOR.runtimeIdentity);
    assert.equal(audit.session_id, RUNTIME_ACTOR.sessionId);
    assert.equal(audit.task_id, RUNTIME_ACTOR.taskId);
    assert.equal(audit.grant_id, RUNTIME_ACTOR.grantId);
    assert.equal(audit.delegated_by, RUNTIME_ACTOR.delegatedBy);
    assert.equal(audit.decision_id, writeRow.environment.pdpDecisionId);
    assert.notEqual(audit.decision_id, toolRow.environment.pdpDecisionId);
  }

  // 既有 join 语义不变：erp_audit_event.decision_id 只 join 写门 `ad_erp_*` 行。
  const joined = await pool.query(
    `SELECT d.id, d.action FROM erp_audit_event e
       JOIN authorization_decisions d ON d.environment->>'pdpDecisionId' = e.decision_id
      WHERE e.request_id = $1 AND d.request_id = $1`,
    [requestId],
  );
  assert.equal(joined.rows.length, 2, 'ATTEMPTED/SUCCEEDED 两条审计都 join 到写门行');
  assert.ok(joined.rows.every((row) => row.id === writeRow.id && row.action === 'erp.update_work_order_status'));
  assert.equal((await verifyErpAuditChain(pool)).valid, true);
});

test('内容寻址 id + ON CONFLICT：同请求重放返回 inserted=false 且不新增行（真库唯一约束）', async () => {
  const input = {
    actor: ACTOR,
    toolName: 'erp.query_inventory_availability',
    toolKind: 'read',
    effect: 'PERMIT',
    reasonCode: 'EXPLICIT_ALLOW',
    requestId: 'db-request-idempotent-decisions',
    decisionId: 'dec_db_test',
    policyVersion: 'pol_db_test',
    policyDigest: `sha256:${'a'.repeat(64)}`,
    adapterMode: 'mock',
  };
  const first = await recordErpDecision(pool, input);
  const second = await recordErpDecision(pool, input);
  assert.ok(first && second);
  assert.equal(first.inserted, true);
  assert.equal(second.inserted, false);
  assert.equal(first.id, second.id);
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM authorization_decisions WHERE id = $1', [first.id]);
  assert.equal(rows[0].count, 1);
  assert.equal(first.id, erpDecisionIdOf({
    tenantId: ACTOR.tenantId, subject: ACTOR.subjectId, action: ERP_TOOL_ACTION,
    resource: erpToolResource(input.toolName), decision: 'PERMIT', reason: 'EXPLICIT_ALLOW',
    idempotencyKey: null, requestId: input.requestId,
  }));
});

/* ==================== stdio + 真 DATABASE_URL ==================== */

function spawnStdio(env) {
  const child = spawn(process.execPath, ['--import', 'tsx', STDIO_ENTRY], {
    cwd: GOVERNANCE_DIR,
    env: { ...process.env, ERP_ADAPTER_MODE: 'mock', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const frames = [];
  const logs = { stderr: '' };
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    for (;;) {
      const index = buffer.indexOf('\n');
      if (index < 0) break;
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) frames.push(JSON.parse(line));
    }
  });
  child.stderr.on('data', (chunk) => { logs.stderr += chunk.toString(); });
  return { child, frames, logs };
}

async function waitFor(child, predicate, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`stdio child exited early (code=${child.exitCode})`);
    const found = predicate();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('stdio child did not produce the expected frame in time');
}

test('F-04 E2E 身份：stdio actor = service/erp-operator（无 DB policy）→ 基线 PERMIT 且决策行落库', async () => {
  const { child, frames, logs } = spawnStdio({
    DATABASE_URL: databaseUrl,
    ERP_MCP_ACTOR_KIND: 'service',
    ERP_MCP_ACTOR_SUBJECT: 'erp-service',
    ERP_MCP_ACTOR_TENANT: 'tenant-a',
    ERP_MCP_ACTOR_ROLES: 'erp-operator',
  });
  try {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: ERP_MCP_PROTOCOL_VERSION } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'erp.query_work_order', arguments: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } } })}\n`);

    const init = await waitFor(child, () => frames.find((frame) => frame.id === 1));
    assert.equal(init.result.protocolVersion, ERP_MCP_PROTOCOL_VERSION);
    const called = await waitFor(child, () => frames.find((frame) => frame.id === 2));
    assert.equal(called.result.isError, false, JSON.stringify(called.result) + logs.stderr);
    assert.equal(called.result.structuredContent._meta.adapterMode, 'mock');
    assert.equal(called.result.structuredContent._meta.fixture, 'kitted');

    const { rows } = await pool.query(
      `SELECT id, tenant_id, subject_kind, resource, action, decision, reason, request_id, environment
         FROM authorization_decisions
        WHERE subject = 'erp-service' AND request_id LIKE 'mcp-stdio:%'
        ORDER BY decided_at DESC LIMIT 1`,
    );
    assert.equal(rows.length, 1, `stdio erp-operator must persist a decision row; stderr=${logs.stderr}`);
    const [row] = rows;
    assert.equal(row.tenant_id, 'tenant-a');
    assert.equal(row.subject_kind, 'service');
    assert.equal(row.resource, erpToolResource('erp.query_work_order'));
    assert.equal(row.action, ERP_TOOL_ACTION);
    assert.equal(row.decision, 'PERMIT');
    assert.equal(row.reason, 'EXPLICIT_ALLOW', 'erp-operator 走 policy-as-code 基线（无需 DB 种子）');
    assert.equal(row.environment.toolKind, 'read');
    assert.match(logs.stderr, /decisions=database/);
  } finally {
    if (child.exitCode === null) {
      child.stdin.end();
      await new Promise((resolve) => {
        const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
  }
});

test('stdio 真入口 + 真 DB：initialize/tools/list 发现 5 工具，tools/call 成功且决策行落库（mcp-stdio request_id）', async () => {
  const { child, frames, logs } = spawnStdio({
    DATABASE_URL: databaseUrl,
    ERP_MCP_ACTOR_KIND: 'service',
    ERP_MCP_ACTOR_SUBJECT: 'u-stdio-client',
    ERP_MCP_ACTOR_TENANT: 'tenant-a',
    ERP_MCP_ACTOR_ROLES: 'kitting-operator',
    ERP_REQUIRE_WRITE_APPROVAL: 'true',
  });
  try {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: ERP_MCP_PROTOCOL_VERSION } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'erp.query_work_order', arguments: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } } })}\n`);

    const init = await waitFor(child, () => frames.find((frame) => frame.id === 1));
    assert.equal(init.result.protocolVersion, ERP_MCP_PROTOCOL_VERSION);
    const listed = await waitFor(child, () => frames.find((frame) => frame.id === 2));
    assert.equal(listed.result.tools.length, 5);
    const called = await waitFor(child, () => frames.find((frame) => frame.id === 3));
    assert.equal(called.result.isError, false, JSON.stringify(called.result) + logs.stderr);
    assert.equal(called.result.structuredContent.adapterMode, 'mock');
    assert.equal(called.result.structuredContent.fixture, 'kitted');

    const { rows } = await pool.query(
      `SELECT id, subject, tenant_id, resource, action, decision, reason, request_id, environment
         FROM authorization_decisions
        WHERE subject = 'u-stdio-client' AND request_id LIKE 'mcp-stdio:%'
        ORDER BY decided_at DESC LIMIT 1`,
    );
    assert.equal(rows.length, 1, `stdio tool call must persist a decision row; stderr=${logs.stderr}`);
    const [row] = rows;
    assert.equal(row.tenant_id, 'tenant-a');
    assert.equal(row.resource, erpToolResource('erp.query_work_order'));
    assert.equal(row.action, ERP_TOOL_ACTION);
    assert.equal(row.decision, 'PERMIT');
    assert.equal(row.reason, 'EXPLICIT_ALLOW');
    assert.match(row.request_id, /^mcp-stdio:\d+$/);
    assert.equal(row.environment.toolName, 'erp.query_work_order');
    assert.match(logs.stderr, /stdio server ready/);
    assert.match(logs.stderr, /decisions=database/);
  } finally {
    if (child.exitCode === null) {
      child.stdin.end();
      await new Promise((resolve) => {
        const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
  }
});
