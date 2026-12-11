// T2：E-01 授权绑定校验（用户 ↔ 租户 ↔ 资源）。
// 依据 li 2026-11-19 决策：资源与 grant 的权限必须服务端校验，不能只靠页面固定 resourceId。
// 本测试覆盖判定函数（纯逻辑 + 假 DB）；HTTP 层正向链路由 deliv-session-e2 覆盖。
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertPrincipalMayUseResource } from '../src/delivery/session-store.ts';

const TENANT = 'tenant-a';
const PRINCIPAL = 'u.owner';
const RESOURCE = Object.freeze({ resourceId: 'dshres.tenant-a.n1.i1', tenantId: TENANT, ownerUserId: PRINCIPAL });

/** 假 DB：只模拟成员查询（user_tenants ⋈ users）。 */
const dbReturning = (rows) => ({ query: async () => ({ rows }) });
const ACTIVE_MEMBER = dbReturning([{ status: 'active' }]);

/** 以 thunk 形式调用，避免 Promise 提前 reject 造成未处理拒绝。 */
async function codeOf(thunk) {
  try {
    await thunk();
    return null;
  } catch (error) {
    return error?.code ?? 'NO_CODE';
  }
}

const call = (overrides = {}) => () => assertPrincipalMayUseResource(
  overrides.db ?? ACTIVE_MEMBER,
  {
    tenantId: overrides.tenantId ?? TENANT,
    principalUserId: overrides.principalUserId ?? PRINCIPAL,
    resource: overrides.resource ?? RESOURCE,
  },
);

test('T2-AUTHZ：用户 own 本租户资源 → 放行', async () => {
  await assert.doesNotReject(call());
});

test('T2-AUTHZ：缺少用户身份 → SES_PRINCIPAL_REQUIRED', async () => {
  assert.equal(await codeOf(call({ principalUserId: '' })), 'SES_PRINCIPAL_REQUIRED');
});

test('T2-AUTHZ：资源租户与会话租户不一致 → SES_TENANT_BINDING_MISMATCH', async () => {
  assert.equal(
    await codeOf(call({ resource: { ...RESOURCE, tenantId: 'tenant-b' } })),
    'SES_TENANT_BINDING_MISMATCH',
  );
});

test('T2-AUTHZ：用户不在该租户 → SES_PRINCIPAL_TENANT_DENIED', async () => {
  assert.equal(await codeOf(call({ db: dbReturning([]) })), 'SES_PRINCIPAL_TENANT_DENIED');
});

test('T2-AUTHZ：用户非 active → SES_PRINCIPAL_TENANT_DENIED', async () => {
  assert.equal(
    await codeOf(call({ db: dbReturning([{ status: 'suspended' }]) })),
    'SES_PRINCIPAL_TENANT_DENIED',
  );
});

test('T2-AUTHZ：资源无归属用户（共享资源）→ SES_RESOURCE_OWNER_REQUIRED', async () => {
  assert.equal(
    await codeOf(call({ resource: { ...RESOURCE, ownerUserId: null } })),
    'SES_RESOURCE_OWNER_REQUIRED',
  );
});

test('T2-AUTHZ：用户 A 使用 B 的资源 → SES_RESOURCE_NOT_BOUND_TO_PRINCIPAL', async () => {
  assert.equal(
    await codeOf(call({ resource: { ...RESOURCE, ownerUserId: 'u.someone-else' } })),
    'SES_RESOURCE_NOT_BOUND_TO_PRINCIPAL',
  );
});

test('T2-AUTHZ：失败一律 403，且不回显资源归属细节', async () => {
  const failure = await call({ resource: { ...RESOURCE, ownerUserId: 'u.other' } })().catch((error) => error);
  assert.equal(failure?.status, 403);
  assert.equal(failure?.code, 'SES_RESOURCE_NOT_BOUND_TO_PRINCIPAL');
  assert.ok(!String(failure?.message ?? '').includes('u.other'), 'message must not leak the real owner');
});
