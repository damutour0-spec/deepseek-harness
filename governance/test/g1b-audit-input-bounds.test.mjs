// SEC C3 / L4：受众拒绝审计的输入边界（`resource` / `details.requestUrl`）。
//
// 背景：未路由（404）时 Fastify 的 `routeOptions.url` 为 null，受众判定回落到原始 URL；
// 原始 `req.url` 由调用方控制且无长度上限。持有「有效但受众不符」RIT 的主体可对任意 404
// 路径发请求，使审计行 `resource` 最长可达 Node URL 上限。修复（不改变拒绝语义）：
//   - resource 只由 `METHOD + 路由模板` 构成；未路由/非规范路径 → 常量 `METHOD unrouted`；
//   - details.routeTemplate 在未路由/非规范路径上为 null；
//   - details.requestUrl / resource 截断到固定上限（不拆分代理对）。
//
// 生产装配的端到端断言（真实 Fastify + Postgres）在 p1-7b-bearer-rit 的默认策略用例内。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ENDPOINT_AUDIENCE_UNROUTED_RESOURCE,
  RUNTIME_AUDIT_RESOURCE_MAX_LENGTH,
  RUNTIME_AUDIT_URL_MAX_LENGTH,
  boundAuditResource,
  boundAuditUrl,
  endpointAudienceAuditResource,
  endpointAudienceAuditRouteTemplate,
} from '../src/runtime-identity/audit-input.ts';
import { resolveEndpointAudience } from '../src/runtime-identity/audience-registry.ts';
import { RUNTIME_RESOLVE_PATH } from '../src/delivery/runtime-resolve.ts';

test('C3/L4：未路由 / 非规范路径的审计 resource 使用常量，不写入攻击者可控 URL', () => {
  const longUrl = `/__sec-l4/${'a'.repeat(4096)}?q=${'b'.repeat(2048)}`;
  const unrouted = resolveEndpointAudience({ method: 'POST', url: longUrl });
  assert.equal(unrouted.reason, 'UNROUTED');
  assert.equal(endpointAudienceAuditResource(unrouted), `POST ${ENDPOINT_AUDIENCE_UNROUTED_RESOURCE}`);
  assert.equal(endpointAudienceAuditResource(unrouted).includes('a'.repeat(64)), false);
  assert.equal(endpointAudienceAuditRouteTemplate(unrouted), null, 'unrouted paths must not leak into routeTemplate');

  const nonCanonical = resolveEndpointAudience({ method: 'POST', url: `${RUNTIME_RESOLVE_PATH}/` });
  assert.equal(nonCanonical.reason, 'NON_CANONICAL_PATH');
  assert.equal(endpointAudienceAuditResource(nonCanonical), `POST ${ENDPOINT_AUDIENCE_UNROUTED_RESOURCE}`);
  assert.equal(endpointAudienceAuditRouteTemplate(nonCanonical), null);

  // 已登记端点 / 已路由但未登记端点：resource 只含服务端路由模板（安全、可关联）。
  const registered = resolveEndpointAudience({ method: 'POST', routeTemplate: RUNTIME_RESOLVE_PATH });
  assert.equal(endpointAudienceAuditResource(registered), `POST ${RUNTIME_RESOLVE_PATH}`);
  assert.equal(endpointAudienceAuditRouteTemplate(registered), RUNTIME_RESOLVE_PATH);

  const notRegistered = resolveEndpointAudience({ method: 'GET', routeTemplate: '/api/v1/nodes' });
  assert.equal(notRegistered.reason, 'ROUTE_NOT_REGISTERED');
  assert.equal(endpointAudienceAuditResource(notRegistered), 'GET /api/v1/nodes');
  assert.equal(endpointAudienceAuditRouteTemplate(notRegistered), '/api/v1/nodes');

  // 空/缺失 resolution 也不抛错（审计路径不得因诊断字段缺失而二次失败）。
  assert.equal(endpointAudienceAuditResource(null), `UNKNOWN ${ENDPOINT_AUDIENCE_UNROUTED_RESOURCE}`);
  assert.equal(endpointAudienceAuditRouteTemplate(undefined), null);
});

test('C3/L4：requestUrl 截断到固定上限、不拆分代理对，空值返回 null', () => {
  const longUrl = `/${'x'.repeat(RUNTIME_AUDIT_URL_MAX_LENGTH * 4)}?q=${'y'.repeat(RUNTIME_AUDIT_URL_MAX_LENGTH)}`;
  const bounded = boundAuditUrl(longUrl);
  assert.ok(bounded);
  assert.equal(bounded.length, RUNTIME_AUDIT_URL_MAX_LENGTH);
  assert.equal(bounded.endsWith('…'), true);
  assert.equal(bounded.includes('y'), false, 'query must not survive the bounded prefix');

  // 恰好等于上限：原样保留（不引入不必要的改写）。
  const exact = `/${'z'.repeat(RUNTIME_AUDIT_URL_MAX_LENGTH - 1)}`;
  assert.equal(boundAuditUrl(exact), exact);

  // 截断点落在代理对中间：丢弃高代理项，绝不产生半个字符。
  const splitPair = `/${'a'.repeat(5)}😀z`;
  assert.equal(boundAuditUrl(splitPair, 8), `/${'a'.repeat(5)}…`);

  assert.equal(boundAuditUrl(null), null);
  assert.equal(boundAuditUrl(undefined), null);
  assert.equal(boundAuditUrl(12345), null);
  assert.equal(boundAuditUrl('   '), null);
});

test('C3/L4：resource 同样有固定上限（路由 PEP 的请求体声明值也不能撑爆审计）', () => {
  const longResource = `qms-tool:${'t'.repeat(RUNTIME_AUDIT_RESOURCE_MAX_LENGTH * 4)}`;
  const bounded = boundAuditResource(longResource);
  assert.ok(bounded);
  assert.equal(bounded.length, RUNTIME_AUDIT_RESOURCE_MAX_LENGTH);
  assert.equal(bounded.endsWith('…'), true);
  assert.equal(boundAuditResource('qms-tool:query_work_order'), 'qms-tool:query_work_order');
  assert.equal(boundAuditResource(''), null);
});
