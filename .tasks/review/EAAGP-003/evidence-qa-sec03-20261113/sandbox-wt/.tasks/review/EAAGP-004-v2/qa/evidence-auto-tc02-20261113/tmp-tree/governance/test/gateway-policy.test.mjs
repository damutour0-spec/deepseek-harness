import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateEgress,
  evaluateMcpTool,
  ipv4CompatibleToIpv4,
  ipv4MappedToIpv4,
  isPrivateHost,
  loadGatewayPolicy,
  normalizeHost,
  normalizePolicy,
} from '../src/gateway-policy.ts';

const basePolicy = normalizePolicy({
  egress: {
    default: 'deny',
    allow: ['api.example.com', 'partner.example.com', '*.partner.example.com'],
    deny: ['*.blocked.example'],
  },
  mcp: {
    default: 'deny',
    allow: ['github:read_*', 'warehouse:query_*'],
    deny: ['github:delete_*', '*:*.write'],
  },
});

test('host normalization rejects schemes, userinfo and malformed targets', () => {
  assert.equal(normalizeHost('https://API.Example.com:8443/path'), 'api.example.com');
  assert.equal(normalizeHost('api.example.com'), 'api.example.com');
  assert.equal(normalizeHost('[::1]'), '::1');
  assert.equal(normalizeHost('ftp://api.example.com'), null);
  assert.equal(normalizeHost('http://user:pass@api.example.com'), null);
  assert.equal(normalizeHost('https://api.example.com@evil.example.com'), null);
  assert.equal(normalizeHost('https://api.example.com.evil.example.com/path'), 'api.example.com.evil.example.com');
  assert.equal(normalizeHost('not a host/path'), null);
  assert.equal(normalizeHost(''), null);
});

test('private and metadata addresses are denied by default', () => {
  for (const host of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '172.31.255.1', '169.254.169.254', 'localhost', '::1', 'fe80::1', 'fd00::1']) {
    assert.equal(isPrivateHost(host), true, host);
    const decision = evaluateEgress(basePolicy, host);
    assert.equal(decision.allowed, false, host);
    assert.equal(decision.reason, 'EGRESS_PRIVATE_NETWORK_DENIED');
  }
});

test('IPv4-mapped IPv6 private/metadata addresses are normalized and denied (P1-1)', () => {
  assert.equal(ipv4MappedToIpv4('::ffff:7f00:1'), '127.0.0.1');
  assert.equal(ipv4MappedToIpv4('::ffff:ac10:1'), '172.16.0.1');
  assert.equal(ipv4MappedToIpv4('::ffff:a00:1'), '10.0.0.1');
  assert.equal(ipv4MappedToIpv4('::ffff:a9fe:a9fe'), '169.254.169.254');
  assert.equal(ipv4MappedToIpv4('0:0:0:0:0:ffff:7f00:1'), '127.0.0.1');
  assert.equal(ipv4MappedToIpv4('::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(ipv4MappedToIpv4('::ffff:8.8.8.8'), '8.8.8.8');
  assert.equal(ipv4MappedToIpv4('api.example.com'), null);

  const allowAll = normalizePolicy({ egress: { default: 'allow', allow: ['*'] } });
  for (const host of ['::ffff:7f00:1', '::ffff:ac10:1', '::ffff:a00:1', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:a9fe:a9fe', '::ffff:127.0.0.1']) {
    assert.equal(isPrivateHost(host), true, host);
    const decision = evaluateEgress(allowAll, host);
    assert.equal(decision.allowed, false, host);
    assert.equal(decision.reason, 'EGRESS_PRIVATE_NETWORK_DENIED', host);
  }
  // 公网 IPv4-mapped 地址不应被误判为私网（是否放行仍取决于策略）。
  assert.equal(isPrivateHost('::ffff:8.8.8.8'), false);

  // QA P3 残留：WHATWG 会把 ::127.0.0.1 归一化为 ::7f00:1（IPv4-compatible），也必须拒绝。
  assert.equal(ipv4CompatibleToIpv4('::7f00:1'), '127.0.0.1');
  assert.equal(ipv4CompatibleToIpv4('::a9fe:a9fe'), '169.254.169.254');
  assert.equal(ipv4CompatibleToIpv4('::808:808'), '8.8.8.8');
  assert.equal(isPrivateHost('::7f00:1'), true);
  assert.equal(isPrivateHost('::a9fe:a9fe'), true);
  assert.equal(evaluateEgress(allowAll, 'http://[::127.0.0.1]/').allowed, false);
});

test('domain allowlist matches exact and subdomain wildcards, deny wins', () => {
  assert.equal(evaluateEgress(basePolicy, 'https://api.example.com/v1').allowed, true);
  assert.equal(evaluateEgress(basePolicy, 'https://partner.example.com/v1').allowed, true);
  assert.equal(evaluateEgress(basePolicy, 'https://a.partner.example.com/v1').allowed, true);
  assert.equal(evaluateEgress(basePolicy, 'https://example.com').allowed, false);
  assert.equal(evaluateEgress(basePolicy, 'https://evil.example.com').allowed, false);
  assert.equal(evaluateEgress(basePolicy, 'https://api.blocked.example').allowed, false);
  assert.equal(evaluateEgress(basePolicy, 'https://blocked.example').allowed, false);
  assert.equal(evaluateEgress(basePolicy, 'https://partner.example.com.evil.example').allowed, false);
});

test('deny rule takes precedence over allow rule and default is deny', () => {
  const policy = normalizePolicy({
    egress: { default: 'deny', allow: ['*.example.com'], deny: ['api.example.com'] },
  });
  assert.equal(evaluateEgress(policy, 'https://api.example.com').allowed, false);
  assert.equal(evaluateEgress(policy, 'https://www.example.com').allowed, true);
  assert.equal(evaluateEgress(policy, 'https://other.test').allowed, false);
});

test('MCP allow/deny matches server+tool and runtimeToolName', () => {
  assert.equal(evaluateMcpTool(basePolicy, { server: 'github', tool: 'read_file' }).allowed, true);
  assert.equal(evaluateMcpTool(basePolicy, { server: 'github', tool: 'delete_repo' }).allowed, false);
  assert.equal(evaluateMcpTool(basePolicy, { server: 'warehouse', tool: 'query_sales' }).allowed, true);
  assert.equal(evaluateMcpTool(basePolicy, { server: 'warehouse', tool: 'query_sales.write' }).allowed, false);
  assert.equal(evaluateMcpTool(basePolicy, { server: 'unknown', tool: 'read_file' }).allowed, false);
  assert.equal(evaluateMcpTool(basePolicy, { runtimeToolName: 'mcp__github__read_file' }).allowed, true);
  assert.equal(evaluateMcpTool(basePolicy, { runtimeToolName: 'mcp__github__delete_repo' }).allowed, false);
  assert.equal(evaluateMcpTool(basePolicy, { server: 'github' }).allowed, false);
  assert.equal(evaluateMcpTool(basePolicy, {}).allowed, false);
});

test('policy loads from environment lists and defaults to deny', () => {
  const policy = loadGatewayPolicy({
    GATEWAY_EGRESS_ALLOW: 'api.example.com, *.partner.example.com',
    GATEWAY_EGRESS_DENY: '*.blocked.example',
    GATEWAY_MCP_ALLOW: 'github:read_*',
    GATEWAY_MCP_DENY: 'github:delete_*',
  });
  assert.equal(policy.egress.default, 'deny');
  assert.equal(policy.mcp.default, 'deny');
  assert.equal(evaluateEgress(policy, 'https://api.example.com').allowed, true);
  assert.equal(evaluateMcpTool(policy, { server: 'github', tool: 'read_file' }).allowed, true);
  assert.equal(evaluateMcpTool(policy, { server: 'github', tool: 'delete_repo' }).allowed, false);
  assert.equal(normalizePolicy({}).egress.default, 'deny');
  assert.equal(normalizePolicy({}).mcp.default, 'deny');
});
