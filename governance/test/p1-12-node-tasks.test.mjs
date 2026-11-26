// P1-12：节点任务卡协议（静态任务卡 + 报告回传 API）—— 真实生产装配 + Fastify inject + tmp evidence dir。
//
// 覆盖（docs/ops/node-task-card-template.md / docs/ops/node-task-report-runbook.md）：
//   1) 认证：缺 x-node-task-token → 401；错误 token → 403；服务端未配置 token → 500 fail-closed；
//   2) 校验：非法 taskId → 400；body/taskId 不一致、reportId 非法、status 非法、steps 非法 → 400；
//      非法 JSON → 400；>256KB → 413；
//   3) 成功：201 + `<taskId>/<UTC>-<reportId>.json` 落盘 + index.jsonl 追加 + runtime_audit_event
//      （action=node.task.report，details 不含正文）；同 reportId 重放 → 200 返回已存路径、不重复写；
//   4) 查询：admin 200（只返回 index 元数据，无正文）；非 admin 403；无认证 401；非法 taskId 400。
//
// 真实性边界：本测试用**生产装配** `buildGovernanceApp()`（P0-4b 约定：防止"只在测试里注册"的假阳性），
// 传入真实 Fastify 实例与内存 DB 桩；文件写入真实 tmp 目录。人类认证走真实 HMAC token（issueToken +
// index.ts onRequest 的 verifyToken/users/user_tenants/role_assignment 查询）。PostgreSQL 与 Caddy、
// 真实节点、生产 bind mount 为 NOT RUN（见任务报告的 NOT RUN 段）。
//
// 运行（在 governance/）：
//   & "C:\Program Files\nodejs\node.exe" --import tsx --test --test-concurrency=1 test/p1-12-node-tasks.test.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';

const JWT_SECRET = 'p1-12-node-task-test-secret-at-least-32-chars';
const REPORT_TOKEN = `p1-12-report-token-${'a'.repeat(40)}`;
const TENANT = 'tenant-a';
const ADMIN = 'u.admin';
const VIEWER = 'u.viewer';
const SECRET_SUMMARY = 'node-local diagnostic summary: must never be copied into runtime_audit_event.details';

const evidenceDir = mkdtempSync(join(tmpdir(), 'eaagp-node-task-evidence-'));
// env 必须在 buildGovernanceApp()/请求前就绪：token 与 evidence dir 在**请求时**读取（便于轮换/测试注入）。
process.env.DEPLOYMENT_ENV = 'test';
process.env.AUTH_DISABLED = 'false';
process.env.JWT_SECRET = JWT_SECRET;
process.env.NODE_TASK_REPORT_TOKEN = REPORT_TOKEN;
process.env.NODE_TASK_EVIDENCE_DIR = evidenceDir;
process.env.SERVICE_TENANT_ID = TENANT;

const { buildGovernanceApp } = await import('../src/index.ts');
const { issueToken } = await import('../src/auth-tokens.ts');
const { isNodeTaskReportRequest } = await import('../src/node-tasks/index.ts');

const USERS = new Map([[ADMIN, 'active'], [VIEWER, 'active']]);
const ROLES = new Map([[ADMIN, ['admin']], [VIEWER, ['viewer']]]);
const audits = [];
const auditEventIds = new Set();

/** 内存 Pool 桩：只回答认证查询与 runtime_audit_event 写入；其余返回空行。 */
const pool = {
  query: async (sql, args = []) => {
    if (sql.startsWith('INSERT INTO runtime_audit_event')) {
      // 模拟 ON CONFLICT (event_id) DO NOTHING：同 event_id 重放不产生第二行。
      if (auditEventIds.has(args[0])) return { rows: [], rowCount: 0 };
      auditEventIds.add(args[0]);
      audits.push({ sql, args });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('SELECT status FROM users')) {
      return { rows: USERS.has(args[0]) ? [{ status: USERS.get(args[0]) }] : [] };
    }
    if (sql.startsWith('SELECT ut.tenant_id')) {
      return { rows: [{ tenant_id: TENANT, is_default: true }] };
    }
    if (sql.startsWith('SELECT role FROM role_assignment')) {
      return { rows: (ROLES.get(args[0]) ?? []).map((role) => ({ role })) };
    }
    return { rows: [] };
  },
};

let app;

before(async () => {
  app = Fastify({ logger: false });
  buildGovernanceApp(pool, app);
  await app.ready();
});

after(async () => {
  await app.close();
  rmSync(evidenceDir, { recursive: true, force: true });
});

function humanAuth(userId) {
  return { authorization: `Bearer ${issueToken(userId)}` };
}

function reportBody(taskId, overrides = {}) {
  return {
    reportId: 'rep-20261126-0001',
    taskId,
    status: 'SUCCESS',
    startedAt: '2026-11-26T10:00:00.000Z',
    finishedAt: '2026-11-26T10:05:00.000Z',
    steps: [{ name: 'diagnose-resident-env', status: 'SUCCESS', exitCode: 0 }],
    summary: SECRET_SUMMARY,
    evidence: { files: ['C:/eaagp/runtime/resident.log'] },
    ...overrides,
  };
}

function postReport(taskId, body, { token = REPORT_TOKEN } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token !== null) headers['x-node-task-token'] = token;
  return app.inject({
    method: 'POST',
    url: `/api/v1/node-tasks/${encodeURIComponent(taskId)}/report`,
    headers,
    payload: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function auditEvents(action) {
  return audits
    .filter((entry) => entry.args[7] === action)
    .map((entry) => ({
      outcome: entry.args[13],
      taskId: entry.args[4],
      resource: entry.args[8],
      details: JSON.parse(entry.args[18]),
    }));
}

test('放行判定：仅 POST <prefix><segment>/report（GET 查询与其它路径仍走全局人类认证）', () => {
  assert.equal(isNodeTaskReportRequest('POST', '/api/v1/node-tasks/node-task-0001/report'), true);
  assert.equal(isNodeTaskReportRequest('post', '/api/v1/node-tasks/node-task-0001/report?probe=1'), true);
  // taskId 形状交给 handler 校验（非法 → 400，而不是认证层 401）。
  assert.equal(isNodeTaskReportRequest('POST', '/api/v1/node-tasks/INVALID_TASK/report'), true);
  assert.equal(isNodeTaskReportRequest('GET', '/api/v1/node-tasks/node-task-0001/report'), false);
  assert.equal(isNodeTaskReportRequest('GET', '/api/v1/node-tasks/node-task-0001/reports'), false);
  assert.equal(isNodeTaskReportRequest('POST', '/api/v1/node-tasks/node-task-0001/reports'), false);
  assert.equal(isNodeTaskReportRequest('POST', '/api/v1/node-tasks/a/b/report'), false);
  assert.equal(isNodeTaskReportRequest('POST', '/api/v1/node-tasks//report'), false);
});

test('认证：缺 x-node-task-token → 401；错误 token → 403；两者都不落盘', async () => {
  const taskId = 'node-task-auth-0001';
  const missing = await postReport(taskId, reportBody(taskId), { token: null });
  assert.equal(missing.statusCode, 401, missing.body);
  assert.equal(missing.json().error.code, 'NODE_TASK_TOKEN_MISSING');

  const wrong = await postReport(taskId, reportBody(taskId), { token: `${REPORT_TOKEN}-wrong` });
  assert.equal(wrong.statusCode, 403, wrong.body);
  assert.equal(wrong.json().error.code, 'NODE_TASK_TOKEN_INVALID');

  assert.equal(existsSync(join(evidenceDir, taskId)), false, 'rejected reports must not create evidence dirs/files');

  const denied = auditEvents('node.task.report').filter((event) => event.taskId === taskId);
  assert.deepEqual(denied.map((event) => event.outcome), ['DENY', 'DENY']);
  assert.deepEqual(denied.map((event) => event.details.errorCode), ['NODE_TASK_TOKEN_MISSING', 'NODE_TASK_TOKEN_INVALID']);
});

test('校验：非法 taskId → 400；body.taskId 不一致 / reportId 非法 / status 非法 / steps 非法 → 400', async () => {
  const invalidTask = await postReport('Bad_Task', reportBody('node-task-invalid-0001'));
  assert.equal(invalidTask.statusCode, 400, invalidTask.body);
  assert.equal(invalidTask.json().error.code, 'INVALID_TASK_ID');

  const taskId = 'node-task-invalid-0001';
  const mismatched = await postReport(taskId, reportBody(taskId, { taskId: 'node-task-other-0001' }));
  assert.equal(mismatched.statusCode, 400, mismatched.body);
  assert.equal(mismatched.json().error.code, 'INVALID_REPORT');

  for (const overrides of [
    { reportId: '../escape' },
    { reportId: '.hidden' },
    { status: 'DONE' },
    { startedAt: 'not-a-time' },
    { finishedAt: '2026-11-26T09:00:00.000Z' },
    { steps: [{ status: 'SUCCESS' }] },
    { evidence: 'C:/eaagp/runtime/resident.log' },
  ]) {
    const result = await postReport(taskId, reportBody(taskId, overrides));
    assert.equal(result.statusCode, 400, `overrides=${JSON.stringify(overrides)} → ${result.body}`);
    assert.equal(result.json().error.code, 'INVALID_REPORT');
  }

  const badJson = await postReport(taskId, '{"reportId":', {});
  assert.equal(badJson.statusCode, 400, badJson.body);
  assert.equal(badJson.json().error.code, 'INVALID_JSON_BODY');

  assert.equal(existsSync(join(evidenceDir, taskId)), false);
});

test('大小：正文 >256KB → 413（解析阶段拒绝，不落盘、不进审计 PERMIT）', async () => {
  const taskId = 'node-task-large-0001';
  const oversized = reportBody(taskId, { summary: 'x'.repeat(300 * 1024) });
  const result = await postReport(taskId, oversized);
  assert.equal(result.statusCode, 413, result.body.slice(0, 300));
  assert.equal(result.json().error.code, 'NODE_TASK_REPORT_TOO_LARGE');
  assert.equal(existsSync(join(evidenceDir, taskId)), false);
  assert.equal(auditEvents('node.task.report').some((event) => event.outcome === 'PERMIT' && event.taskId === taskId), false);
});

let stored; // 成功用例的响应，供重放/查询复用

test('成功：201 + 报告落盘 + index.jsonl + 审计（PERMIT，details 不含正文）', async () => {
  const taskId = 'node-task-0001-resident-relative-paths';
  const reportId = 'rep-20261126-0001';
  const result = await postReport(taskId, reportBody(taskId, { reportId }));
  assert.equal(result.statusCode, 201, result.body);
  assert.deepEqual(Object.keys(result.json()).sort(), ['receivedAt', 'reportId', 'storedPath']);
  stored = result.json();
  assert.equal(stored.reportId, reportId);
  assert.match(stored.storedPath, new RegExp(`^${taskId}/\\d{8}T\\d{9}Z-${reportId}\\.json$`));

  const absolute = join(evidenceDir, stored.storedPath);
  assert.equal(existsSync(absolute), true);
  const envelope = JSON.parse(readFileSync(absolute, 'utf8'));
  assert.equal(envelope.schemaVersion, 'eaagp.node-task-report/v1');
  assert.equal(envelope.taskId, taskId);
  assert.equal(envelope.receivedAt, stored.receivedAt);
  assert.equal(envelope.report.summary, SECRET_SUMMARY);
  assert.deepEqual(envelope.report.steps, [{ name: 'diagnose-resident-env', status: 'SUCCESS', exitCode: 0 }]);

  const indexLines = readFileSync(join(evidenceDir, taskId, 'index.jsonl'), 'utf8').trim().split('\n');
  assert.equal(indexLines.length, 1);
  const indexEntry = JSON.parse(indexLines[0]);
  assert.deepEqual(Object.keys(indexEntry).sort(), ['reportId', 'size', 'status', 'storedPath', 'ts']);
  assert.equal(indexEntry.ts, stored.receivedAt);
  assert.equal(indexEntry.reportId, reportId);
  assert.equal(indexEntry.status, 'SUCCESS');
  assert.equal(indexEntry.storedPath, stored.storedPath);
  assert.ok(indexEntry.size > 0 && indexEntry.size <= 256 * 1024, `size=${indexEntry.size}`);

  const permits = auditEvents('node.task.report').filter((event) => event.outcome === 'PERMIT' && event.taskId === taskId);
  assert.equal(permits.length, 1);
  assert.equal(permits[0].resource, `node-task/${taskId}`);
  assert.deepEqual(permits[0].details, {
    taskId,
    reportId,
    status: 'SUCCESS',
    size: indexEntry.size,
    storedPath: stored.storedPath,
    replayed: false,
  });
  const auditText = JSON.stringify(permits[0].details);
  assert.equal(auditText.includes(SECRET_SUMMARY), false, 'audit details must not contain report summary');
  assert.equal(auditText.includes('C:/eaagp/runtime/resident.log'), false, 'audit details must not contain evidence content');
});

test('幂等：同 reportId 重放 → 200 返回已存路径，不覆盖、不追加 index、不重复审计行', async () => {
  const taskId = 'node-task-0001-resident-relative-paths';
  const replay = await postReport(taskId, reportBody(taskId, { reportId: 'rep-20261126-0001' }));
  assert.equal(replay.statusCode, 200, replay.body);
  assert.deepEqual(Object.keys(replay.json()).sort(), ['receivedAt', 'replayed', 'reportId', 'storedPath']);
  assert.equal(replay.json().storedPath, stored.storedPath);
  assert.equal(replay.json().receivedAt, stored.receivedAt);
  assert.equal(replay.json().replayed, true);

  const files = readdirSync(join(evidenceDir, taskId));
  assert.equal(files.filter((name) => name.endsWith('.json')).length, 1);
  assert.equal(readFileSync(join(evidenceDir, taskId, 'index.jsonl'), 'utf8').trim().split('\n').length, 1);

  const auditLines = audits.filter((entry) => entry.args[7] === 'node.task.report'
    && JSON.parse(entry.args[18]).reportId === 'rep-20261126-0001');
  // 审计写入 helper 用同 event_id（ON CONFLICT DO NOTHING），重放不应产生第二行 PERMIT。
  assert.equal(auditLines.filter((entry) => entry.args[13] === 'PERMIT').length, 1);
});

test('幂等边界：reportId 后缀不得误匹配（`abc` 不得被当成 `x-abc` 的重放）', async () => {
  const taskId = 'node-task-idempotency-suffix-0001';
  const first = await postReport(taskId, reportBody(taskId, { reportId: 'x-abc' }));
  assert.equal(first.statusCode, 201, first.body);

  const second = await postReport(taskId, reportBody(taskId, { reportId: 'abc' }));
  assert.equal(second.statusCode, 201, `reportId=abc must be a new report, got ${second.body}`);
  assert.notEqual(second.json().storedPath, first.json().storedPath);

  const files = readdirSync(join(evidenceDir, taskId)).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 2);
});

test('服务端未配置 token → 500 fail-closed（绝不落盘）', async () => {
  const taskId = 'node-task-no-token-0001';
  delete process.env.NODE_TASK_REPORT_TOKEN;
  try {
    const result = await postReport(taskId, reportBody(taskId));
    assert.equal(result.statusCode, 500, result.body);
    assert.equal(result.json().error.code, 'NODE_TASK_REPORT_TOKEN_NOT_CONFIGURED');
    assert.equal(existsSync(join(evidenceDir, taskId)), false);
  } finally {
    process.env.NODE_TASK_REPORT_TOKEN = REPORT_TOKEN;
  }
});

test('查询（admin）：200 只返回 index 元数据，不返回正文', async () => {
  const taskId = 'node-task-0001-resident-relative-paths';
  const result = await app.inject({
    method: 'GET',
    url: `/api/v1/node-tasks/${taskId}/reports`,
    headers: humanAuth(ADMIN),
  });
  assert.equal(result.statusCode, 200, result.body);
  const body = result.json();
  assert.equal(body.taskId, taskId);
  assert.equal(body.count, 1);
  assert.deepEqual(Object.keys(body.reports[0]).sort(), ['reportId', 'size', 'status', 'storedPath', 'ts']);
  assert.equal(body.reports[0].reportId, 'rep-20261126-0001');
  assert.equal(body.reports[0].storedPath, stored.storedPath);
  assert.equal(JSON.stringify(body).includes(SECRET_SUMMARY), false, 'query API must not return report body');
  assert.equal(JSON.stringify(body).includes('diagnose-resident-env'), false, 'query API must not return steps');
});

test('查询：非 admin → 403；未认证 → 401；非法 taskId → 400；不存在任务 → 200 空列表', async () => {
  const taskId = 'node-task-0001-resident-relative-paths';
  const viewer = await app.inject({
    method: 'GET',
    url: `/api/v1/node-tasks/${taskId}/reports`,
    headers: humanAuth(VIEWER),
  });
  assert.equal(viewer.statusCode, 403, viewer.body);
  assert.equal(viewer.json().error.code, 'ADMIN_REQUIRED');

  const anonymous = await app.inject({ method: 'GET', url: `/api/v1/node-tasks/${taskId}/reports` });
  assert.equal(anonymous.statusCode, 401, anonymous.body);

  const invalid = await app.inject({
    method: 'GET',
    url: '/api/v1/node-tasks/Bad_Task/reports',
    headers: humanAuth(ADMIN),
  });
  assert.equal(invalid.statusCode, 400, invalid.body);
  assert.equal(invalid.json().error.code, 'INVALID_TASK_ID');

  const empty = await app.inject({
    method: 'GET',
    url: '/api/v1/node-tasks/node-task-no-reports-0001/reports',
    headers: humanAuth(ADMIN),
  });
  assert.equal(empty.statusCode, 200, empty.body);
  assert.deepEqual(empty.json(), { taskId: 'node-task-no-reports-0001', count: 0, reports: [] });
});
