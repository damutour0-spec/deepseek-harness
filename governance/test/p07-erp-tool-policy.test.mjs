// P0-7 前置 / task-69 交付 1：ERP MCP 工具门策略基线（policy-as-code，不连 DB）。
//
// 覆盖：
//   1) `BUILTIN_POLICY_ROWS` 中新增 `erp.tool.invoke` / `erp-tool:*` 显式 allow，主体与 OBS-7 管理员角色一致；
//   2) 管理员（human + 租户成员）读/写工具 → PERMIT（EXPLICIT_ALLOW），不依赖 DB policy；
//   3) 无角色 → `NO_ROLE_ASSIGNMENT`；普通成员 → `NO_MATCHING_POLICY`（默认拒绝未被放宽）；
//   4) node/service 身份不继承管理员基线；F-04 新增 service/human 的 `erp-operator` 工具门身份；
//   5) 跨租户：`data_scope` 限定的 DB allow 只在同租户命中，异租户 DENY；
//   6) 显式 deny 优先于基线 allow；工具门 allow ≠ 写门 allow（task-67 写语义保持）；
//   7) 基线进入 policyDigest（空 policy 表也有确定性摘要）。
//
// 真实性边界：PDP 为假策略库（test/fixtures/erp-pdp.mjs），不是真实 Postgres 证据。
// 真实 DB 落库见 `p07-erp-mcp-decisions-db.test.mjs` / `p07-erp-audit-db.test.mjs`。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILTIN_ERP_SERVICE_SUBJECTS,
  BUILTIN_ERP_TOOL_ACTION,
  BUILTIN_ERP_TOOL_POLICY_ROWS,
  BUILTIN_ERP_TOOL_SUBJECTS,
  BUILTIN_POLICY_ROWS,
  BUILTIN_POLICY_SUBJECTS,
  BUILTIN_SESSION_READ_ACTION,
  BUILTIN_SESSION_READ_POLICY_ROWS,
  loadPolicySnapshot,
} from '../src/pdp.ts';
import {
  ERP_TOOL_ACTION,
  createPdpErpToolAuthorizer,
  erpToolResource,
} from '../src/integrations/erp-index.ts';
import { createPdpErpWriteAuthorizer } from '../src/integrations/erp-write.ts';
import { createFakePolicyDb } from './fixtures/erp-pdp.mjs';

const READ_TOOL = 'erp.query_work_order';
const WRITE_TOOL = 'erp.update_work_order_status';
const ADMIN = { subjectId: 'u-admin', tenantId: 'tenant-a', kind: 'human', roles: ['tenant-admin'] };

function toolAuthorizer(rows = []) {
  return createPdpErpToolAuthorizer({ db: createFakePolicyDb(rows) });
}

const authorize = (authorizer, actor, toolName, toolKind, requestId) =>
  authorizer.authorize({ actor, toolName, toolKind, requestId });

test('基线登记：erp.tool.invoke / erp-tool:* 显式 allow，管理员角色 + erp-operator（F-04）', () => {
  assert.equal(BUILTIN_ERP_TOOL_ACTION, 'erp.tool.invoke');
  assert.equal(BUILTIN_ERP_TOOL_ACTION, ERP_TOOL_ACTION, 'PDP 基线与 ERP 工具门 action 必须同值');
  assert.deepEqual(BUILTIN_ERP_SERVICE_SUBJECTS, ['erp-operator']);
  assert.deepEqual(BUILTIN_ERP_TOOL_SUBJECTS, [...BUILTIN_POLICY_SUBJECTS, 'erp-operator']);
  assert.equal(BUILTIN_ERP_TOOL_POLICY_ROWS.length, BUILTIN_ERP_TOOL_SUBJECTS.length);
  for (const row of BUILTIN_ERP_TOOL_POLICY_ROWS) {
    assert.ok(BUILTIN_ERP_TOOL_SUBJECTS.includes(row.subject));
    assert.equal(row.action, 'erp.tool.invoke');
    assert.equal(row.resource, 'erp-tool:*');
    assert.equal(row.effect, 'allow');
    assert.equal(row.data_scope, null);
  }
  // 会话只读基线不被 erp-operator 扩大：仍只覆盖管理员角色；总表 = 会话基线 + ERP 工具门基线。
  assert.equal(BUILTIN_SESSION_READ_POLICY_ROWS.length, BUILTIN_POLICY_SUBJECTS.length * 2);
  for (const row of BUILTIN_SESSION_READ_POLICY_ROWS) {
    assert.equal(row.action, BUILTIN_SESSION_READ_ACTION);
    assert.ok(['market:*', 'market-session:*'].includes(row.resource));
    assert.ok(!BUILTIN_ERP_SERVICE_SUBJECTS.includes(row.subject), 'erp-operator 不得获得会话只读基线');
  }
  assert.equal(BUILTIN_POLICY_ROWS.length, BUILTIN_SESSION_READ_POLICY_ROWS.length + BUILTIN_ERP_TOOL_POLICY_ROWS.length);
});

test('管理员读工具 allow：空 DB policy 下仍 PERMIT/EXPLICIT_ALLOW（基线生效），资源为 erp-tool:<tool>', async () => {
  const decision = await authorize(toolAuthorizer([]), ADMIN, READ_TOOL, 'read', 'req-admin-read');
  assert.equal(decision.effect, 'PERMIT');
  assert.equal(decision.reasonCode, 'EXPLICIT_ALLOW');
  assert.match(decision.decisionId, /^dec_/);
  assert.match(decision.policyVersion, /^pol_[0-9a-f]{16}$/);
  assert.match(decision.policyDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(decision.obligations.approvalRequired, false);
  assert.equal(erpToolResource(READ_TOOL), 'erp-tool:erp.query_work_order');
});

test('管理员写工具 allow（工具门）：PERMIT；写门仍由 DB policy 决定 → 空 DB 时写门 DENY（task-67 语义保持）', async () => {
  const toolDecision = await authorize(toolAuthorizer([]), ADMIN, WRITE_TOOL, 'write', 'req-admin-write');
  assert.equal(toolDecision.effect, 'PERMIT');
  assert.equal(toolDecision.reasonCode, 'EXPLICIT_ALLOW');

  const writeAuthorizer = createPdpErpWriteAuthorizer({ db: createFakePolicyDb([]) });
  const writeDecision = await writeAuthorizer.authorize({
    actor: { ...ADMIN, roles: ['tenant-admin', 'kitting-operator'] },
    workOrderNo: 'WO-BASE-001',
    fromStatus: '1',
    targetStatus: '4',
    reason: 'test',
    idempotencyKey: 'policy-baseline-write-1',
    adapterMode: 'mock',
    requestId: 'req-admin-write',
  });
  assert.equal(writeDecision.effect, 'DENY');
  assert.equal(writeDecision.reasonCode, 'NO_MATCHING_POLICY', '工具门基线不得放行写门');

  const allowedWrite = createPdpErpWriteAuthorizer({
    db: createFakePolicyDb([
      { id: 1, subject: 'tenant-admin', resource: 'erp.work-order:*', action: 'erp.update_work_order_status', data_scope: null, effect: 'allow' },
    ]),
  });
  const permitted = await allowedWrite.authorize({
    actor: ADMIN,
    workOrderNo: 'WO-BASE-001',
    fromStatus: '1',
    targetStatus: '4',
    reason: 'test',
    idempotencyKey: 'policy-baseline-write-2',
    adapterMode: 'mock',
    requestId: 'req-admin-write-2',
  });
  assert.equal(permitted.effect, 'PERMIT', '写门只认真实 DB allow（部署登记 §14.3）');
  assert.equal(permitted.reasonCode, 'EXPLICIT_ALLOW');
});

test('无角色/普通成员/非人类身份：默认拒绝未被基线放宽', async () => {
  const noRole = await authorize(toolAuthorizer([]), { ...ADMIN, roles: [] }, READ_TOOL, 'read', 'req-no-role');
  assert.equal(noRole.effect, 'DENY');
  assert.equal(noRole.reasonCode, 'NO_ROLE_ASSIGNMENT');

  const member = await authorize(toolAuthorizer([]), { ...ADMIN, roles: ['member'] }, READ_TOOL, 'read', 'req-member');
  assert.equal(member.effect, 'DENY');
  assert.equal(member.reasonCode, 'NO_MATCHING_POLICY');

  const node = await authorize(
    toolAuthorizer([]),
    { subjectId: 'node-1', tenantId: 'tenant-a', kind: 'node', roles: ['tenant-admin'] },
    READ_TOOL,
    'read',
    'req-node',
  );
  assert.equal(node.effect, 'DENY', '管理员基线仍只覆盖 human（node 需 DB policy）');
  assert.equal(node.reasonCode, 'NO_MATCHING_POLICY');

  const service = await authorize(
    toolAuthorizer([]),
    { subjectId: 'svc-1', tenantId: 'tenant-a', kind: 'service', roles: ['tenant-admin'] },
    READ_TOOL,
    'read',
    'req-service',
  );
  assert.equal(service.effect, 'DENY', 'service 不继承管理员基线；只有 erp-operator 工具门角色');
  assert.equal(service.reasonCode, 'NO_MATCHING_POLICY');
});

test('F-04 E2E 身份：service/human + erp-operator → 工具门 PERMIT（空 DB 基线），node/无角色仍 DENY', async () => {
  const service = { subjectId: 'erp-service', tenantId: 'tenant-a', kind: 'service', roles: ['erp-operator'] };
  const readDecision = await authorize(toolAuthorizer([]), service, READ_TOOL, 'read', 'req-erp-service-read');
  assert.equal(readDecision.effect, 'PERMIT');
  assert.equal(readDecision.reasonCode, 'EXPLICIT_ALLOW');
  assert.match(readDecision.decisionId, /^dec_/);
  assert.match(readDecision.policyVersion, /^pol_[0-9a-f]{16}$/);

  const writeToolDecision = await authorize(toolAuthorizer([]), service, WRITE_TOOL, 'write', 'req-erp-service-write');
  assert.equal(writeToolDecision.effect, 'PERMIT', 'erp-operator 覆盖工具门（读+写）；写门仍由 DB policy 决定');

  const human = { subjectId: 'u-erp-operator', tenantId: 'tenant-a', kind: 'human', roles: ['erp-operator'] };
  const humanDecision = await authorize(toolAuthorizer([]), human, READ_TOOL, 'read', 'req-erp-human-read');
  assert.equal(humanDecision.effect, 'PERMIT');

  const node = await authorize(
    toolAuthorizer([]),
    { subjectId: 'node-erp', tenantId: 'tenant-a', kind: 'node', roles: ['erp-operator'] },
    READ_TOOL,
    'read',
    'req-erp-node-read',
  );
  assert.equal(node.effect, 'DENY', 'F-04 只放宽 human/service；node 仍需 DB policy');
  assert.equal(node.reasonCode, 'NO_MATCHING_POLICY');

  const noRoles = await authorize(
    toolAuthorizer([]),
    { subjectId: 'erp-service-no-roles', tenantId: 'tenant-a', kind: 'service', roles: [] },
    READ_TOOL,
    'read',
    'req-erp-service-no-roles',
  );
  assert.equal(noRoles.effect, 'DENY');
  assert.equal(noRoles.reasonCode, 'NO_ROLE_ASSIGNMENT');
});

test('跨租户仍默认 DENY：data_scope=tenant-a 的 DB allow 不被 tenant-b 的 actor 继承', async () => {
  const authorizer = createPdpErpToolAuthorizer({
    db: createFakePolicyDb([
      {
        id: 1,
        subject: 'erp-e2e-runner',
        resource: 'erp-tool:*',
        action: ERP_TOOL_ACTION,
        data_scope: 'tenant-a',
        effect: 'allow',
      },
    ]),
  });
  const tenantB = {
    subjectId: 'erp-service-b',
    tenantId: 'tenant-b',
    kind: 'service',
    roles: ['erp-e2e-runner'],
  };
  const denied = await authorize(authorizer, tenantB, READ_TOOL, 'read', 'req-erp-cross-tenant');
  assert.equal(denied.effect, 'DENY');
  assert.equal(denied.reasonCode, 'NO_MATCHING_POLICY', 'data_scope=tenant-a 不得被 tenant-b actor 继承');

  const tenantA = { ...tenantB, subjectId: 'erp-service-a', tenantId: 'tenant-a' };
  const permitted = await authorize(authorizer, tenantA, READ_TOOL, 'read', 'req-erp-own-tenant');
  assert.equal(permitted.effect, 'PERMIT');
  assert.equal(permitted.reasonCode, 'EXPLICIT_ALLOW');
});

test('跨租户：data_scope 限定的 DB allow 只在同租户命中，异租户 DENY', async () => {
  const rows = [
    {
      id: 1,
      subject: 'kitting-operator',
      resource: 'erp-tool:*',
      action: ERP_TOOL_ACTION,
      data_scope: 'tenant-a',
      effect: 'allow',
    },
  ];
  const authorizer = toolAuthorizer(rows);
  const own = await authorize(
    authorizer,
    { subjectId: 'u-op-a', tenantId: 'tenant-a', kind: 'human', roles: ['kitting-operator'] },
    READ_TOOL,
    'read',
    'req-tenant-a',
  );
  assert.equal(own.effect, 'PERMIT');
  assert.equal(own.reasonCode, 'EXPLICIT_ALLOW');

  const other = await authorize(
    authorizer,
    { subjectId: 'u-op-b', tenantId: 'tenant-b', kind: 'human', roles: ['kitting-operator'] },
    READ_TOOL,
    'read',
    'req-tenant-b',
  );
  assert.equal(other.effect, 'DENY', '同主体在异租户不得继承 data_scope=tenant-a 的 allow');
  assert.equal(other.reasonCode, 'NO_MATCHING_POLICY');
  assert.notEqual(other.policyVersion, undefined);
});

test('显式 deny 优先：DB deny 覆盖基线 allow（EXPLICIT_DENY）', async () => {
  const denyRows = [
    { id: 1, subject: 'tenant-admin', resource: 'erp-tool:*', action: ERP_TOOL_ACTION, data_scope: null, effect: 'deny' },
  ];
  const decision = await authorize(toolAuthorizer(denyRows), ADMIN, WRITE_TOOL, 'write', 'req-explicit-deny');
  assert.equal(decision.effect, 'DENY');
  assert.equal(decision.reasonCode, 'EXPLICIT_DENY');
});

test('基线进入 policyDigest：空 policy 表也有确定性摘要，且与无基线内容不同', async () => {
  const db = createFakePolicyDb([]);
  const first = await loadPolicySnapshot(db);
  const second = await loadPolicySnapshot(db);
  assert.equal(first.digest, second.digest, '同一代码 + 同一 DB 内容 → 摘要稳定');
  assert.match(first.digest, /^sha256:[0-9a-f]{64}$/);
  assert.match(first.version, /^pol_[0-9a-f]{16}$/);
  assert.equal(first.version, `pol_${first.digest.slice('sha256:'.length, 'sha256:'.length + 16)}`);
  // 基线（会话 + ERP 工具门）参与摘要：空表摘要不会等于“无任何策略行”的空摘要。
  const { digestContent } = await import('../src/compiler.ts');
  assert.notEqual(first.digest, digestContent([]));
});
