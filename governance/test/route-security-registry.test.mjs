// EAAGP-003 S0 路由安全硬化（独立安全卡）：route security registry 结构测试。
// 只读 registry 与源码常量，不启动 Fastify、不连数据库。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUDIT_READER_ROLES, PLATFORM_ADMIN_ROLES, ROUTE_RESOURCE_RESOLVERS, ROUTE_SECURITY,
  ROUTE_SECURITY_REGISTRY, TENANT_ADMIN_ROLES, findRouteSecurity, matchRouteSecurity, routeSecurityKey,
} from '../src/route-security.ts';
import { SINGLE_TENANT_GRANT_ROLES } from '../src/policy.ts';
import { SEC_APPROVALS_PATH, SEC_APPROVAL_SWEEP_PATH } from '../src/sec-approvals.ts';
// P1-8a：legacy 移动审批迁移路径常量（approvals-store.ts，无 SQL 副作用）。
import { LEGACY_APPROVAL_V1_PATH } from '../src/approvals-store.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

// S0 §2.2 的 6 条高危路由：必须登记且已接线（route-guard）。
const HIGH_RISK = [
  { id: 'auth.sync', method: 'POST', path: '/auth/sync', caller: 'platform-admin', action: 'sec.identity.sync' },
  { id: 'auth.revoke', method: 'POST', path: '/auth/revoke', caller: 'platform-admin', action: 'sec.identity.sync' },
  { id: 'roles.read', method: 'GET', path: '/roles/:user', caller: 'self-or-platform-admin', action: 'sec.membership.read' },
  { id: 'auth.sync-runs', method: 'GET', path: '/auth/sync-runs', caller: 'platform-admin', action: 'sec.audit.read' },
  { id: 'audit.events', method: 'GET', path: '/audit/events', caller: 'audit-reader', action: 'sec.audit.read' },
  { id: 'audit.authz', method: 'GET', path: '/audit/authz', caller: 'audit-reader', action: 'sec.audit.read' },
];

test('registry：6 条高危路由均已登记、带 human principal 与 route-guard 执行点', () => {
  for (const expected of HIGH_RISK) {
    const entry = findRouteSecurity(expected.method, expected.path);
    assert.ok(entry, `missing registry entry ${expected.method} ${expected.path}`);
    assert.equal(entry.id, expected.id);
    assert.equal(entry.security.caller, expected.caller);
    assert.equal(entry.security.action, expected.action);
    assert.equal(entry.security.principal, 'human');
    assert.equal(entry.security.enforcement, 'route-guard');
    assert.notEqual(entry.security.audit, 'none');
    assert.ok(entry.security.pep, `${expected.id} should name its PEP`);
  }
  // handler 引用的是同一批对象，避免「测试通过但 handler 用了另一个 entry」。
  assert.equal(ROUTE_SECURITY.authSync.id, 'auth.sync');
  assert.equal(ROUTE_SECURITY.authRevoke.id, 'auth.revoke');
  assert.equal(ROUTE_SECURITY.rolesRead.id, 'roles.read');
  assert.equal(ROUTE_SECURITY.syncRuns.id, 'auth.sync-runs');
  assert.equal(ROUTE_SECURITY.auditEvents.id, 'audit.events');
  assert.equal(ROUTE_SECURITY.auditAuthz.id, 'audit.authz');
});

test('registry：覆盖敏感路由族且无重复键', () => {
  const keys = ROUTE_SECURITY_REGISTRY.map((entry) => routeSecurityKey(entry.method, entry.path));
  assert.equal(new Set(keys).size, keys.length, 'duplicate method+path');
  assert.equal(new Set(ROUTE_SECURITY_REGISTRY.map((entry) => entry.id)).size, ROUTE_SECURITY_REGISTRY.length, 'duplicate id');
  const families = new Set(ROUTE_SECURITY_REGISTRY.map((entry) => entry.family));
  for (const family of ['auth', 'roles', 'audit', 'policy', 'approvals', 'resource-revocation']) {
    assert.ok(families.has(family), `family ${family} not covered`);
  }
  const countBy = (family) => ROUTE_SECURITY_REGISTRY.filter((entry) => entry.family === family).length;
  // P1-8a：7 条 SEC v2 审批 + 6 条 legacy 移动审批迁移（/api/v1/approvals/legacy*）= 13。
  assert.equal(countBy('approvals'), 13);
  assert.equal(countBy('resource-revocation'), 7);
  assert.ok(countBy('auth') >= 9);
});

test('registry：每条 security 元数据结构完整（principal/caller/tenantScope/audit/enforcement）', () => {
  const principals = new Set(['human', 'node', 'service', 'runtime', 'human-or-node', 'any']);
  const callers = new Set(['public', 'authenticated', 'platform-admin', 'audit-reader', 'self-or-platform-admin', 'tenant-admin', 'sec-service']);
  const tenantScopes = new Set(['none', 'caller', 'resource', 'selected-for-create']);
  const audits = new Set(['none', 'metadata', 'sensitive', 'export']);
  const enforcements = new Set(['route-guard', 'global-auth', 'declared']);
  for (const entry of ROUTE_SECURITY_REGISTRY) {
    assert.ok(entry.id && entry.family && entry.method && entry.path, JSON.stringify(entry));
    const security = entry.security;
    assert.ok(principals.has(security.principal), `${entry.id} principal=${security.principal}`);
    assert.ok(callers.has(security.caller), `${entry.id} caller=${security.caller}`);
    assert.ok(tenantScopes.has(security.tenantScope), `${entry.id} tenantScope=${security.tenantScope}`);
    assert.ok(audits.has(security.audit), `${entry.id} audit=${security.audit}`);
    assert.ok(enforcements.has(security.enforcement), `${entry.id} enforcement=${security.enforcement}`);
    if (security.resourceResolver) assert.ok(ROUTE_RESOURCE_RESOLVERS[security.resourceResolver], `${entry.id} has unknown resourceResolver ${security.resourceResolver}`);
    // /authz/check 的 Action 由调用方自报（S2 才强制注册校验），其余 route-guard 必须有 canonical Action。
    if (security.enforcement === 'route-guard' && !entry.id.startsWith('authz.check')) {
      assert.ok(security.action, `${entry.id} route-guard without canonical action`);
    }
  }
});

test('registry：action 均为 action-registry 中已登记的 canonical Action', () => {
  const registryPath = join(HERE, '../../.tasks/review/EAAGP-003/action-registry.json');
  if (!existsSync(registryPath)) return; // 设计包未随仓库分发时跳过（不把缺文件当失败）。
  const raw = JSON.parse(readFileSync(registryPath, 'utf8'));
  const canonical = new Set((raw.actions ?? []).map((item) => item.action));
  assert.ok(canonical.size > 0);
  for (const entry of ROUTE_SECURITY_REGISTRY) {
    if (entry.security.action) assert.ok(canonical.has(entry.security.action), `${entry.id} references unregistered action ${entry.security.action}`);
  }
});

test('registry：SEC 审批路径与 sec-approvals.ts 的常量一致（防路径漂移）', () => {
  assert.equal(findRouteSecurity('POST', SEC_APPROVALS_PATH)?.id, 'approvals.create');
  assert.equal(findRouteSecurity('GET', SEC_APPROVALS_PATH)?.id, 'approvals.list');
  assert.equal(findRouteSecurity('POST', SEC_APPROVAL_SWEEP_PATH)?.id, 'approvals.sweep');
  assert.equal(findRouteSecurity('GET', '/api/v1/approvals/:approvalId')?.id, 'approvals.detail');
});

// P1-8a：legacy 移动审批迁移（approvals-v1.ts）。路径必须与 SEC v2 的 /api/v1/approvals 同前缀但
// **不与任何 SEC 模板重复**（否则 Fastify 注册期 FST_ERR_DUPLICATED_ROUTE / 或 SEC 详情被静态路由遮蔽）。
test('registry：P1-8a legacy 审批迁移路由已登记且与 SEC v2 路径不冲突', () => {
  const legacyRoutes = [
    ['GET', `${LEGACY_APPROVAL_V1_PATH}`, 'approvals.legacy.list'],
    ['POST', `${LEGACY_APPROVAL_V1_PATH}`, 'approvals.legacy.create'],
    ['GET', `${LEGACY_APPROVAL_V1_PATH}/:id`, 'approvals.legacy.detail'],
    ['POST', `${LEGACY_APPROVAL_V1_PATH}/:id/decide`, 'approvals.legacy.decide'],
    ['POST', `${LEGACY_APPROVAL_V1_PATH}/:id/approve`, 'approvals.legacy.approve'],
    ['POST', `${LEGACY_APPROVAL_V1_PATH}/:id/reject`, 'approvals.legacy.reject'],
  ];
  for (const [method, path, id] of legacyRoutes) {
    const entry = findRouteSecurity(method, path);
    assert.ok(entry, `missing registry entry ${method} ${path}`);
    assert.equal(entry.id, id);
    assert.equal(entry.family, 'approvals');
    assert.equal(entry.security.principal, 'human', `${id} must be human-only`);
    assert.equal(entry.security.enforcement, 'route-guard');
    assert.ok(entry.security.action?.startsWith('sec.approval.'), `${id} reuses a registered SEC approval action`);
    assert.ok(ROUTE_RESOURCE_RESOLVERS[entry.security.resourceResolver], `${id} resolver`);
  }
  // 与 SEC v2 模板的 method+path 唯一性（registry 已全局校验，这里再锁一次跨域冲突点）。
  const keys = ROUTE_SECURITY_REGISTRY.map((entry) => `${entry.method} ${entry.path}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(findRouteSecurity('GET', '/api/v1/approvals/:approvalId')?.id, 'approvals.detail');
  assert.equal(findRouteSecurity('GET', '/api/v1/approvals/legacy')?.id, 'approvals.legacy.list');
});

test('registry：角色常量与 policy 的授予白名单同值，审计读取角色可从已有角色名找到', () => {
  assert.deepEqual([...TENANT_ADMIN_ROLES].sort(), [...SINGLE_TENANT_GRANT_ROLES].sort());
  assert.deepEqual([...PLATFORM_ADMIN_ROLES], ['admin']);
  assert.ok(AUDIT_READER_ROLES.includes('admin'));
  assert.ok(AUDIT_READER_ROLES.includes('auditor'));
});

test('registry：模板匹配可用于实际路径，且不误匹配其他方法', () => {
  assert.equal(matchRouteSecurity('GET', '/roles/alice')?.id, 'roles.read');
  assert.equal(matchRouteSecurity('POST', '/auth/sync')?.id, 'auth.sync');
  assert.equal(matchRouteSecurity('GET', '/auth/sync-runs')?.id, 'auth.sync-runs');
  assert.equal(matchRouteSecurity('POST', '/roles/alice'), undefined);
  assert.equal(matchRouteSecurity('GET', '/roles/alice/extra'), undefined);
});
