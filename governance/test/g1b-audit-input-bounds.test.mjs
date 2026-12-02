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
  RUNTIME_AUDIT_QUERY_VALUE_MAX_LENGTH,
  RUNTIME_AUDIT_REQUEST_ID_TAG_HEX_LENGTH,
  RUNTIME_AUDIT_RESOURCE_MAX_LENGTH,
  RUNTIME_AUDIT_URL_MAX_LENGTH,
  auditRequestIdTag,
  boundAuditResource,
  boundAuditUrl,
  boundAuditUrlDetails,
  endpointAudienceAuditResource,
  endpointAudienceAuditRouteTemplate,
  endpointAudienceAuditThrottleResource,
  isSensitiveAuditQueryKey,
  isUnboundedAudienceDenialResolution,
} from '../src/runtime-identity/audit-input.ts';
import { resolveEndpointAudience } from '../src/runtime-identity/audience-registry.ts';
import { runtimeAudienceDenialThrottleKey } from '../src/runtime-identity/audit-throttle.ts';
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

test('O-2：requestUrlOriginalLength 记录原始长度事实（整数、不含原文、不受脱敏/截断影响）', () => {
  const longUrl = `/${'x'.repeat(RUNTIME_AUDIT_URL_MAX_LENGTH * 4)}?token=${'s'.repeat(200)}`;
  const longBounded = boundAuditUrlDetails(longUrl);
  assert.ok(longBounded);
  assert.equal(longBounded.originalLength, longUrl.length);
  assert.equal(Number.isInteger(longBounded.originalLength), true);
  assert.ok(longBounded.originalLength > RUNTIME_AUDIT_URL_MAX_LENGTH * 4);
  assert.equal(longBounded.url.length, RUNTIME_AUDIT_URL_MAX_LENGTH);
  assert.equal(longBounded.truncated, true);

  // 脱敏会让 `url` 变长/变短，但长度事实始终是输入 URL 的原始长度。
  const redacted = '/p?token=super-secret';
  const redactedBounded = boundAuditUrlDetails(redacted);
  assert.ok(redactedBounded);
  assert.equal(redactedBounded.originalLength, redacted.length);
  assert.equal(redactedBounded.url.includes('super-secret'), false);
  assert.notEqual(redactedBounded.url.length, redactedBounded.originalLength);

  // fragment 不计入审计 URL，但仍是原始 URL 的一部分（长度事实不丢）。
  const withFragment = '/p?q=1#frag';
  assert.equal(boundAuditUrlDetails(withFragment).originalLength, withFragment.length);
  // 首尾空白按 trim 后的输入长度计（请求 URL 本身不含首尾空白，保持确定性）。
  assert.equal(boundAuditUrlDetails('  /p?q=1  ').originalLength, '/p?q=1'.length);

  assert.equal(boundAuditUrlDetails(''), null);
  assert.equal(boundAuditUrlDetails(null), null);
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

// ============================== G1-OL / O-6：query 保留/截断策略 ==============================

test('O-6：敏感 query 键的值替换为 [REDACTED]，其余键按原顺序保留', () => {
  const url = '/api/v1/runtime/resolve?token=super-secret&q=visible&access_token=abc&page=2';
  const bounded = boundAuditUrlDetails(url);
  assert.ok(bounded);
  assert.equal(bounded.url, '/api/v1/runtime/resolve?token=[REDACTED]&q=visible&access_token=[REDACTED]&page=2');
  assert.equal(bounded.queryRedacted, true);
  assert.equal(bounded.truncated, false);
  assert.equal(bounded.queryValuesTruncated, false);
  assert.equal(bounded.url.includes('super-secret'), false);
  assert.equal(bounded.url.includes('abc'), false);

  // 百分号编码 / 大小写 / 分隔符变体同样命中（按解码后的规范化键名匹配）。
  for (const key of ['%74oken', 'ACCESS_TOKEN', 'X-Amz-Signature', 'client-secret', 'password', 'apiKey', 'session_id']) {
    assert.equal(isSensitiveAuditQueryKey(key), true, `${key} must be treated as sensitive`);
  }
  assert.equal(isSensitiveAuditQueryKey('q'), false);
  assert.equal(isSensitiveAuditQueryKey('page'), false);
  assert.equal(isSensitiveAuditQueryKey('monkey'), false, 'substring of a value is not a key match');
  assert.equal(isSensitiveAuditQueryKey(''), false);
});

test('O-6：query 值逐项截断（64 字符）+ 整体 512 截断，标记分别上报', () => {
  const valueBounded = boundAuditUrlDetails(`/p?q=${'y'.repeat(RUNTIME_AUDIT_QUERY_VALUE_MAX_LENGTH * 3)}`);
  assert.ok(valueBounded);
  assert.equal(valueBounded.queryValuesTruncated, true);
  assert.equal(valueBounded.truncated, false);
  assert.equal(valueBounded.url.includes('y'.repeat(RUNTIME_AUDIT_QUERY_VALUE_MAX_LENGTH + 1)), false);
  assert.equal(valueBounded.url.endsWith('…'), true);

  const totalBounded = boundAuditUrlDetails(`/${'z'.repeat(RUNTIME_AUDIT_URL_MAX_LENGTH * 2)}?q=1`);
  assert.ok(totalBounded);
  assert.equal(totalBounded.truncated, true);
  assert.equal(totalBounded.url.length, RUNTIME_AUDIT_URL_MAX_LENGTH);
  assert.equal(totalBounded.url.endsWith('…'), true);

  // fragment 不进入服务端审计；空 segment 丢弃；无 query 时原样保留。
  assert.equal(boundAuditUrlDetails('/p?q=1#frag').url, '/p?q=1');
  assert.equal(boundAuditUrlDetails('/p?a=1&&b=2').url, '/p?a=1&b=2');
  assert.equal(boundAuditUrlDetails('/p').url, '/p');
  assert.equal(boundAuditUrlDetails(''), null);
});

test('O-6：脱敏在整体截断之前完成——截断不会把凭据"截回来"，也不会丢脱敏标记', () => {
  const url = `/${'a'.repeat(RUNTIME_AUDIT_URL_MAX_LENGTH + 100)}?token=${'s'.repeat(200)}&q=1`;
  const bounded = boundAuditUrlDetails(url);
  assert.ok(bounded);
  assert.equal(bounded.truncated, true);
  // 路径本身超长 → 截断发生在?之前：标记仍保留（query 不在可见 URL 内，但已按策略处理过）。
  assert.equal(bounded.queryRedacted, true);
  assert.equal(bounded.url.includes('ssssss'), false);
});

// ============================== G1-OL / O-1：requestId 关联标记 ==============================

test('O-1：requestIdTag 确定性、非明文、定长；非法输入为 null', () => {
  const requestId = '6f1f1d9e-0d6a-4d5f-9a1c-2b3c4d5e6f70';
  const tag = auditRequestIdTag(requestId);
  assert.ok(tag);
  assert.equal(tag, auditRequestIdTag(requestId), 'the same requestId must always produce the same tag');
  assert.notEqual(tag, auditRequestIdTag(`${requestId}x`));
  assert.equal(tag.length, 'rid_'.length + RUNTIME_AUDIT_REQUEST_ID_TAG_HEX_LENGTH);
  assert.match(tag, /^rid_[0-9a-f]{32}$/);
  assert.equal(tag.includes(requestId), false);
  assert.equal(auditRequestIdTag('  '), null);
  assert.equal(auditRequestIdTag(undefined), null);
  assert.equal(auditRequestIdTag({ id: requestId }), null);
});

// ============================== G1-OL / O-5：限速作用范围 ==============================

test('O-5：只有未路由 / 非规范路径的拒绝属于"行数无界"（已登记/未登记路由不参与限速）', () => {
  const unrouted = resolveEndpointAudience({ method: 'GET', url: '/nope?q=1' });
  const nonCanonical = resolveEndpointAudience({ method: 'POST', url: `${RUNTIME_RESOLVE_PATH}/` });
  const registered = resolveEndpointAudience({ method: 'POST', routeTemplate: RUNTIME_RESOLVE_PATH });
  const routeNotRegistered = resolveEndpointAudience({ method: 'GET', routeTemplate: '/api/v1/nodes' });
  assert.equal(isUnboundedAudienceDenialResolution(unrouted), true);
  assert.equal(isUnboundedAudienceDenialResolution(nonCanonical), true);
  assert.equal(isUnboundedAudienceDenialResolution(registered), false);
  assert.equal(isUnboundedAudienceDenialResolution(routeNotRegistered), false);
  assert.equal(isUnboundedAudienceDenialResolution(null), false);
});

test('R-1：限速键的资源维度不含 METHOD（方法轮换不产生新键）', () => {
  const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'PROPFIND', 'PURGE', 'M-SEARCH'];
  const throttleResources = methods.map((method) => endpointAudienceAuditThrottleResource(
    resolveEndpointAudience({ method, url: '/__r1/nope' }),
  ));
  assert.equal(new Set(throttleResources).size, 1, 'all methods must collapse to one throttle resource');
  assert.equal(throttleResources[0], ENDPOINT_AUDIENCE_UNROUTED_RESOURCE);

  // 已路由端点同理：资源维度只保留服务端模板，方法只留在审计 resource 里。
  const registered = resolveEndpointAudience({ method: 'POST', routeTemplate: RUNTIME_RESOLVE_PATH });
  assert.equal(endpointAudienceAuditThrottleResource(registered), RUNTIME_RESOLVE_PATH);
  assert.equal(endpointAudienceAuditThrottleResource(null), ENDPOINT_AUDIENCE_UNROUTED_RESOURCE);

  const getKey = runtimeAudienceDenialThrottleKey({
    tenantId: 'tenant-a',
    runtimeIdentity: 'runtime:node:node-a',
    resource: throttleResources[0],
  });
  const postKey = runtimeAudienceDenialThrottleKey({
    tenantId: 'tenant-a',
    runtimeIdentity: 'runtime:node:node-a',
    resource: throttleResources[1],
  });
  assert.equal(getKey, postKey, 'the throttle key must not depend on METHOD');
  assert.equal(getKey.split('\u0000').length, 3);
});
