import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { registerGateway } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';

const policy = normalizePolicy({
  egress: {
    default: 'deny',
    allow: ['api.example.com'],
    deny: ['*.blocked.example'],
  },
  mcp: {
    default: 'deny',
    allow: ['github:read_*'],
    deny: ['github:delete_*'],
  },
});

function makePool({ failAudit = false } = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, args = []) => {
      calls.push({ sql, args });
      if (sql.startsWith('INSERT INTO authz_log') && failAudit) throw new Error('audit unavailable');
      return { rows: [] };
    },
  };
}

const defaultDnsLookup = async (host) => (
  host === 'api.example.com' ? [{ address: '93.184.216.34', family: 4 }] : []
);

async function makeApp(pool, { policyOverride = policy, dnsLookup = defaultDnsLookup } = {}) {
  const app = Fastify({ logger: false });
  registerGateway(app, pool, { policy: policyOverride, dnsLookup });
  await app.ready();
  return app;
}

function auditCalls(pool) {
  return pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authz_log'));
}

test('allowlisted egress is allowed and audited', async () => {
  const pool = makePool();
  const app = await makeApp(pool);
  try {
    const response = await app.inject({
      method: 'POST', url: '/gateway/egress/check',
      payload: { url: 'https://api.example.com/orders', sessionId: 'ses_1', tenantId: 'tenant_a' },
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().allowed, true);
    assert.equal(response.json().host, 'api.example.com');
    const audits = auditCalls(pool);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].args[0], 'gateway');
    assert.equal(audits[0].args[1], 'egress:api.example.com');
    assert.equal(audits[0].args[2], 'gateway.egress');
    assert.equal(audits[0].args[4], true);
    assert.match(String(audits[0].args[3]), /ses_1/);
    assert.match(String(audits[0].args[3]), /93\.184\.216\.34/);
    assert.deepEqual(response.json().resolvedIps, ['93.184.216.34']);
    assert.equal(response.json().pinnedIp, '93.184.216.34');
  } finally { await app.close(); }
});

test('unauthorized domain is rejected with audit', async () => {
  const pool = makePool();
  const app = await makeApp(pool);
  try {
    const response = await app.inject({
      method: 'POST', url: '/gateway/egress/check',
      payload: { url: 'https://evil.example.com/exfil', sessionId: 'ses_1' },
    });
    assert.equal(response.statusCode, 403, response.body);
    assert.equal(response.json().error.code, 'EGRESS_DOMAIN_DENIED');
    assert.ok(response.json().error.requestId);
    const audits = auditCalls(pool);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].args[4], false);
    assert.equal(audits[0].args[1], 'egress:evil.example.com');
  } finally { await app.close(); }
});

test('deny rule overrides allow and private metadata address is blocked', async () => {
  const pool = makePool();
  const app = await makeApp(pool);
  try {
    const blocked = await app.inject({
      method: 'POST', url: '/gateway/egress/check',
      payload: { host: 'api.blocked.example' },
    });
    assert.equal(blocked.statusCode, 403);
    assert.equal(blocked.json().error.code, 'EGRESS_DOMAIN_DENIED');

    const metadata = await app.inject({
      method: 'POST', url: '/gateway/egress/check',
      payload: { url: 'http://169.254.169.254/latest/meta-data' },
    });
    assert.equal(metadata.statusCode, 403);
    assert.equal(metadata.json().error.code, 'EGRESS_PRIVATE_NETWORK_DENIED');
    assert.equal(auditCalls(pool).length, 2);
    assert.equal(auditCalls(pool).every((call) => call.args[4] === false), true);
  } finally { await app.close(); }
});

test('MCP allowlisted tool is allowed and audited', async () => {
  const pool = makePool();
  const app = await makeApp(pool);
  try {
    const response = await app.inject({
      method: 'POST', url: '/gateway/mcp/check',
      payload: { server: 'github', tool: 'read_file', sessionId: 'ses_2' },
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().allowed, true);
    const audits = auditCalls(pool);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].args[1], 'mcp:github:read_file');
    assert.equal(audits[0].args[2], 'gateway.mcp');
    assert.equal(audits[0].args[4], true);
  } finally { await app.close(); }
});

test('unauthorized and denylisted MCP tools are rejected with audit', async () => {
  const pool = makePool();
  const app = await makeApp(pool);
  try {
    const denied = await app.inject({
      method: 'POST', url: '/gateway/mcp/check',
      payload: { server: 'github', tool: 'delete_repo', sessionId: 'ses_2' },
    });
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.json().error.code, 'MCP_TOOL_DENIED');

    const unknown = await app.inject({
      method: 'POST', url: '/gateway/mcp/check',
      payload: { server: 'unknown', tool: 'read_file' },
    });
    assert.equal(unknown.statusCode, 403);
    assert.equal(unknown.json().error.code, 'MCP_TOOL_DENIED');

    const runtimeDenied = await app.inject({
      method: 'POST', url: '/gateway/mcp/check',
      payload: { runtimeToolName: 'mcp__github__delete_repo' },
    });
    assert.equal(runtimeDenied.statusCode, 403);

    const audits = auditCalls(pool);
    assert.equal(audits.length, 3);
    assert.equal(audits.every((call) => call.args[4] === false), true);
  } finally { await app.close(); }
});

test('audit persistence failure fails closed even for allowlisted targets', async () => {
  const pool = makePool({ failAudit: true });
  const app = await makeApp(pool);
  try {
    const egress = await app.inject({
      method: 'POST', url: '/gateway/egress/check',
      payload: { url: 'https://api.example.com/orders' },
    });
    assert.equal(egress.statusCode, 503);
    assert.equal(egress.json().error.code, 'GATEWAY_AUDIT_UNAVAILABLE');

    const mcp = await app.inject({
      method: 'POST', url: '/gateway/mcp/check',
      payload: { server: 'github', tool: 'read_file' },
    });
    assert.equal(mcp.statusCode, 503);
    assert.equal(mcp.json().error.code, 'GATEWAY_AUDIT_UNAVAILABLE');
  } finally { await app.close(); }
});

test('missing target or MCP identity is a 400 without allow', async () => {
  const pool = makePool();
  const app = await makeApp(pool);
  try {
    const egress = await app.inject({ method: 'POST', url: '/gateway/egress/check', payload: {} });
    assert.equal(egress.statusCode, 400);
    assert.equal(egress.json().error.code, 'EGRESS_TARGET_REQUIRED');

    const mcp = await app.inject({ method: 'POST', url: '/gateway/mcp/check', payload: {} });
    assert.equal(mcp.statusCode, 400);
    assert.equal(mcp.json().error.code, 'MCP_TOOL_REQUIRED');
  } finally { await app.close(); }
});

test('DNS resolution to private/metadata IP is rejected (rebinding)', async () => {
  const pool = makePool();
  let lookedUp = 0;
  const app = await makeApp(pool, {
    dnsLookup: async (host) => {
      lookedUp += 1;
      assert.equal(host, 'api.example.com');
      return [{ address: '169.254.169.254', family: 4 }];
    },
  });
  try {
    const response = await app.inject({
      method: 'POST', url: '/gateway/egress/check',
      payload: { url: 'https://api.example.com/latest/meta-data', sessionId: 'ses_dns' },
    });
    assert.equal(response.statusCode, 403, response.body);
    assert.equal(response.json().error.code, 'EGRESS_DNS_PRIVATE_IP_DENIED');
    assert.equal(response.json().blockedIp, '169.254.169.254');
    assert.equal(lookedUp, 1);
    const audits = auditCalls(pool);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].args[4], false);
    assert.match(String(audits[0].args[3]), /169\.254\.169\.254/);
  } finally { await app.close(); }
});

test('mixed public/private DNS answers are rejected fail-closed', async () => {
  const pool = makePool();
  const app = await makeApp(pool, {
    dnsLookup: async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ],
  });
  try {
    const response = await app.inject({
      method: 'POST', url: '/gateway/egress/check',
      payload: { host: 'api.example.com' },
    });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'EGRESS_DNS_PRIVATE_IP_DENIED');
    assert.equal(response.json().blockedIp, '10.0.0.5');
  } finally { await app.close(); }
});

test('DNS answer as IPv4-mapped private IPv6 is rejected', async () => {
  const pool = makePool();
  const app = await makeApp(pool, {
    dnsLookup: async () => [{ address: '::ffff:a9fe:a9fe', family: 6 }],
  });
  try {
    const response = await app.inject({
      method: 'POST', url: '/gateway/egress/check',
      payload: { host: 'api.example.com' },
    });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'EGRESS_DNS_PRIVATE_IP_DENIED');
    assert.equal(response.json().blockedIp, '::ffff:a9fe:a9fe');
  } finally { await app.close(); }
});

test('DNS resolution failure is rejected fail-closed', async () => {  const pool = makePool();
  const app = await makeApp(pool, {
    dnsLookup: async () => { throw new Error('SERVFAIL'); },
  });
  try {
    const response = await app.inject({
      method: 'POST', url: '/gateway/egress/check',
      payload: { url: 'https://api.example.com/orders' },
    });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'EGRESS_DNS_RESOLUTION_FAILED');
  } finally { await app.close(); }
});

test('public IP literal is checked without DNS', async () => {
  const pool = makePool();
  const literalPolicy = normalizePolicy({
    egress: { default: 'deny', allow: ['93.184.216.34'] },
    mcp: { default: 'deny' },
  });
  let lookedUp = 0;
  const app = await makeApp(pool, {
    policyOverride: literalPolicy,
    dnsLookup: async () => { lookedUp += 1; return []; },
  });
  try {
    const response = await app.inject({
      method: 'POST', url: '/gateway/egress/check', payload: { host: '93.184.216.34' },
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().pinnedIp, '93.184.216.34');
    assert.equal(lookedUp, 0);
  } finally { await app.close(); }
});
