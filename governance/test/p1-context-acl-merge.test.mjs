// EAAGP-PHASE2-P1 / P1-4：ACL 合并回归（P1-1 差距项：context-studio.ts / context-service.ts 重复 principalAllowed）。
//
// 行为不变证明：
//   1) context-studio.ts 不再定义第二份 principalAllowed，改为从 context-service.ts 导入；
//   2) 唯一实现对一组 ACL/principal/providerScope 组合的输出逐字等于 P0 两份实现的语义（参考实现固化）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { principalAllowed } from '../src/context-service.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

/** P0 语义参考实现（刻意逐字保留旧两份实现的判定顺序）。 */
function referencePrincipalAllowed(acl, principal, providerScopes = []) {
  const roles = acl?.roles ?? [];
  const scopes = acl?.scopes ?? [];
  const roleAllowed = !roles.length || roles.some((item) => (principal?.roles ?? []).includes(item));
  const scopeAllowed = !scopes.length || scopes.some((item) => (principal?.scopes ?? []).includes(item));
  const providerAllowed = !providerScopes.length || providerScopes.some((item) => (principal?.scopes ?? []).includes(item));
  const requiredRoles = acl?.requiredRoles ?? [];
  const requiredAllowed = !requiredRoles.length || requiredRoles.some((item) => (principal?.roles ?? []).includes(item));
  return roleAllowed && scopeAllowed && providerAllowed && requiredAllowed;
}

const CASES = [
  { acl: {}, principal: {}, providerScopes: [] },
  { acl: { roles: ['operator'] }, principal: { roles: ['operator'] }, providerScopes: [] },
  { acl: { roles: ['operator'] }, principal: { roles: ['viewer'] }, providerScopes: [] },
  { acl: { roles: [] }, principal: { roles: ['viewer'] }, providerScopes: [] },
  { acl: { scopes: ['ctx.work'] }, principal: { scopes: ['ctx.work'] }, providerScopes: [] },
  { acl: { scopes: ['ctx.work'] }, principal: { scopes: ['ctx.realtime'] }, providerScopes: [] },
  { acl: {}, principal: { scopes: ['ctx.work'] }, providerScopes: ['ctx.work'] },
  { acl: {}, principal: { scopes: ['ctx.realtime'] }, providerScopes: ['ctx.work'] },
  { acl: { requiredRoles: ['context-runner'] }, principal: { roles: ['context-runner'] }, providerScopes: [] },
  { acl: { requiredRoles: ['context-runner'] }, principal: { roles: ['viewer'] }, providerScopes: [] },
  { acl: { roles: ['operator'], scopes: ['ctx.work'], requiredRoles: ['context-runner'] }, principal: { roles: ['operator', 'context-runner'], scopes: ['ctx.work'] }, providerScopes: ['ctx.work'] },
  { acl: { roles: ['operator'], scopes: ['ctx.work'], requiredRoles: ['context-runner'] }, principal: { roles: ['operator'], scopes: ['ctx.work'] }, providerScopes: ['ctx.work'] },
  { acl: { roles: ['operator'] }, principal: null, providerScopes: [] },
  { acl: null, principal: { roles: ['operator'], scopes: ['ctx.work'] }, providerScopes: [] },
];

test('principalAllowed：唯一实现与 P0 参考语义完全一致（行为不变）', () => {
  for (const [index, input] of CASES.entries()) {
    const actual = principalAllowed(input.acl, input.principal, input.providerScopes);
    const expected = referencePrincipalAllowed(input.acl, input.principal, input.providerScopes);
    assert.equal(actual, expected, `case ${index}: ${JSON.stringify(input)}`);
  }
  // 关键语义：空 ACL/空 providerScopes 不限制；角色、scope、requiredRoles 任一不满足即拒绝。
  assert.equal(principalAllowed({}, {}, []), true);
  assert.equal(principalAllowed({ roles: ['a'] }, { roles: ['b'] }, []), false);
  assert.equal(principalAllowed({}, { scopes: ['s'] }, ['s']), true);
  assert.equal(principalAllowed({}, { scopes: ['x'] }, ['s']), false);
  assert.equal(principalAllowed({ requiredRoles: ['r'] }, { roles: [] }, []), false);
});

test('context-studio.ts 不再定义重复 principalAllowed，且从 context-service.ts 导入', () => {
  const studio = readFileSync(join(HERE, '../src/context-studio.ts'), 'utf8');
  const service = readFileSync(join(HERE, '../src/context-service.ts'), 'utf8');
  assert.equal(/function\s+principalAllowed\s*\(/.test(studio), false, 'context-studio.ts must not define principalAllowed');
  assert.match(studio, /import\s*\{[^}]*principalAllowed[^}]*\}\s*from\s*'\.\/context-service\.js'/, 'context-studio.ts must import principalAllowed from context-service.js');
  assert.equal((service.match(/function\s+principalAllowed\s*\(/g) ?? []).length, 1, 'context-service.ts must hold exactly one principalAllowed definition');
});
