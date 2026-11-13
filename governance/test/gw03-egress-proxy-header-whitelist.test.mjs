// TC-GW-03（Manager 2026-11-13 19:21 D）：出站代理响应头 x-request-id / x-eaagp-egress 的字符白名单。
// 桩网关（动态端口）返回可控的 status/body；代理日志用 log 回调收集；响应用原始 TCP 读取，便于检查回车换行注入。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import http from 'node:http';
import net from 'node:net';
import { createHash } from 'node:crypto';
import {
  createEgressProxy, localRequestId, sanitizeGatewayValues, isSafeRequestId, isSafeCode,
  REQUEST_ID_PATTERN, CODE_PATTERN, INVALID_CODE_REPLACEMENT, VALUE_REPLACED_CODE,
} from '../../deploy/egress-proxy/gw-egress-proxy.mjs';

const UUID = '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b';
const LOCAL_RID = /^proxy-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOG_KEYS = ['allowed', 'code', 'host', 'kind', 'port', 'principal', 'requestId', 'tenant', 'ts'];
const sha16 = (v) => createHash('sha256').update(v, 'utf8').digest('hex').slice(0, 16);

const servers = [];
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const stub = { status: 200, body: {} };
let stubPort; let closedPort; let targetPort;

before(async () => {
  const stubGateway = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(stub.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(stub.body)); });
  });
  servers.push(stubGateway);
  stubPort = await listen(stubGateway);
  const target = http.createServer((req, res) => { res.writeHead(200); res.end('ok'); });
  servers.push(target);
  targetPort = await listen(target);
  const tmp = net.createServer();
  closedPort = await listen(tmp);
  await new Promise((r) => tmp.close(r));
});

after(async () => {
  for (const s of servers) { s.closeAllConnections?.(); await new Promise((r) => s.close(() => r())); }
});

async function withProxy(gatewayPort, fn) {
  const logs = [];
  const proxy = createEgressProxy({
    gatewayUrl: `http://127.0.0.1:${gatewayPort}`, token: 't', timeoutMs: 1500,
    log: (e) => logs.push(e), warn: () => {},
    dial: () => ({ host: '127.0.0.1', port: targetPort }),
  });
  const port = await listen(proxy);
  try { return await fn({ port, logs }); } finally {
    proxy.closeAllConnections?.();
    await new Promise((r) => proxy.close(() => r()));
  }
}

/** 原始 TCP 发送请求，读到连接关闭或空行后的首部为止，返回 { status, headerLines, raw }。 */
function rawRequest(port, text) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(text));
    let buf = '';
    const finish = () => {
      sock.destroy();
      const head = buf.split('\r\n\r\n')[0];
      const lines = head.split('\r\n');
      resolve({ status: Number(lines[0].split(' ')[1]), headerLines: lines.slice(1), raw: buf });
    };
    sock.setEncoding('latin1');
    sock.on('data', (d) => { buf += d; if (buf.includes('\r\n\r\n')) finish(); });
    sock.on('end', finish);
    sock.on('error', reject);
    setTimeout(finish, 3000).unref();
  });
}
const httpReq = (port) => rawRequest(port, 'GET http://allowed.test/ HTTP/1.1\r\nHost: allowed.test\r\nConnection: close\r\n\r\n');
const connectReq = (port) => rawRequest(port, 'CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\n');
const header = (r, name) => {
  const hits = r.headerLines.filter((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  assert.equal(hits.length, 1, `exactly one ${name} header: ${JSON.stringify(r.headerLines)}`);
  return hits[0].slice(name.length + 1).trim();
};
function assertNoInjectedHeaders(r) {
  for (const l of r.headerLines) assert.match(l, /^(content-type|x-eaagp-egress|x-request-id|date|connection|keep-alive|transfer-encoding|content-length): /i, `unexpected header line ${JSON.stringify(l)}`);
}
function assertDecisionLog(entry) {
  assert.deepEqual(Object.keys(entry).sort(), LOG_KEYS, JSON.stringify(entry));
}
function assertReplacementLog(entry, fields) {
  assert.deepEqual(Object.keys(entry).sort(), [...LOG_KEYS, 'replaced', 'replacedFields'].sort(), JSON.stringify(entry));
  assert.equal(entry.replaced, true);
  assert.equal(entry.code, VALUE_REPLACED_CODE);
  assert.deepEqual(entry.replacedFields.map((f) => f.field), fields.map(([f]) => f));
  entry.replacedFields.forEach((f, i) => {
    assert.equal(f.length, fields[i][1].length);
    assert.equal(f.sha256, sha16(fields[i][1]));
  });
}

test('白名单：本地生成的 requestId 符合 requestId 白名单', () => {
  for (let i = 0; i < 500; i += 1) {
    const id = localRequestId();
    assert.match(id, LOCAL_RID);
    assert.ok(isSafeRequestId(id));
  }
  assert.ok(isSafeRequestId(UUID));
  assert.ok(isSafeRequestId('req-1'));
  assert.ok(isSafeRequestId('req-zik0zj'));
  for (const bad of ['', 'req-', 'req-12345678', 'REQ-1', 'req-1 ', 'req-1\n', 'req-1\r\nx: y', `${UUID}\n`, UUID.toUpperCase(),
    `proxy-${UUID}x`, 'gw-req-1', '<script>', '../x', 'ｒｅｑ-1', 'a'.repeat(5000), null, 42]) {
    assert.equal(isSafeRequestId(bad), false, JSON.stringify(bad));
  }
  assert.ok(isSafeCode('EGRESS_DOMAIN_DENIED'));
  assert.ok(isSafeCode('A'.repeat(64)));
  for (const bad of ['', 'A'.repeat(65), 'egress_denied', 'EGRESS-DENIED', 'EGRESS_DENIED\r\nX-Evil: 1', 'EGRESS DENIED', 'ＥＧＲＥＳＳ', null]) {
    assert.equal(isSafeCode(bad), false, JSON.stringify(bad));
  }
  assert.equal(String(REQUEST_ID_PATTERN.flags), '');
  assert.equal(String(CODE_PATTERN.flags), '');
});

test('sanitizeGatewayValues：合规原样保留；不合规替换且记录不含原值', () => {
  const ok = sanitizeGatewayValues({ ok: false, code: 'EGRESS_DOMAIN_DENIED', requestId: UUID, tenant: 'plant-a' });
  assert.deepEqual(ok.replacedFields, []);
  assert.equal(ok.result.requestId, UUID);
  assert.equal(ok.result.code, 'EGRESS_DOMAIN_DENIED');
  const nullRid = sanitizeGatewayValues({ ok: false, code: 'GW_EGRESS_GATEWAY_UNAVAILABLE', requestId: null });
  assert.deepEqual(nullRid.replacedFields, []);
  assert.equal(nullRid.result.requestId, null);
  const evil = 'x\r\nSet-Cookie: pwned=1';
  const bad = sanitizeGatewayValues({ ok: false, code: 'bad\r\ncode', requestId: evil });
  assert.match(bad.result.requestId, LOCAL_RID);
  assert.equal(bad.result.code, INVALID_CODE_REPLACEMENT);
  assert.ok(!JSON.stringify(bad.replacedFields).includes('pwned'));
  assert.ok(!JSON.stringify(bad.replacedFields).includes('bad'));
});

test('网关不可用：HTTP / CONNECT 本地生成的 requestId 符合白名单，无替换日志', async () => {
  await withProxy(closedPort, async ({ port, logs }) => {
    const h = await httpReq(port);
    const c = await connectReq(port);
    for (const r of [h, c]) {
      assert.equal(r.status, 503);
      assertNoInjectedHeaders(r);
      assert.equal(header(r, 'x-eaagp-egress'), 'GW_EGRESS_GATEWAY_UNAVAILABLE');
      assert.ok(isSafeRequestId(header(r, 'x-request-id')));
      assert.match(header(r, 'x-request-id'), LOCAL_RID);
    }
    assert.equal(logs.length, 2);
    logs.forEach((e) => { assertDecisionLog(e); assert.ok(isSafeRequestId(e.requestId)); });
  });
});

const BAD_RIDS = [
  ['回车换行注入', 'abc\r\nSet-Cookie: pwned=1'],
  ['仅换行', `${UUID}\nx-evil: 1`],
  ['超长', `${UUID}${'a'.repeat(4096)}`],
  ['特殊字符', '<script>alert(1)</script>'],
  ['空格', 'req-1 x'],
  ['全角', 'ｒｅｑ-1'],
  ['旧测试格式', 'gw-req-1'],
];
for (const [label, rid] of BAD_RIDS) {
  test(`网关返回不合规 requestId（${label}）：HTTP / CONNECT 都替换为 proxy-<uuid>，写替换日志，不回显不记原值`, async () => {
    stub.status = 403;
    stub.body = { error: { code: 'EGRESS_DOMAIN_DENIED', message: 'denied', requestId: rid }, tenantId: 'plant-a' };
    await withProxy(stubPort, async ({ port, logs }) => {
      for (const send of [httpReq, connectReq]) {
        logs.length = 0;
        const r = await send(port);
        assert.equal(r.status, 403);
        assertNoInjectedHeaders(r);
        assert.equal(header(r, 'x-eaagp-egress'), 'EGRESS_DOMAIN_DENIED');
        const sent = header(r, 'x-request-id');
        assert.match(sent, LOCAL_RID);
        assert.ok(!r.raw.includes('pwned') && !r.raw.includes('x-evil') && !r.raw.includes('<script>'));
        assert.equal(logs.length, 2, JSON.stringify(logs));
        assertReplacementLog(logs[0], [['requestId', rid]]);
        assertDecisionLog(logs[1]);
        assert.equal(logs[1].code, 'EGRESS_DOMAIN_DENIED');
        assert.equal(logs[0].requestId, sent);
        assert.equal(logs[1].requestId, sent);
        assert.equal(logs[0].tenant, 'plant-a');
        const text = JSON.stringify(logs);
        assert.ok(!text.includes(rid), 'raw value must not be logged');
      }
    });
  });
}

const BAD_CODES = [
  ['回车换行注入', 'EGRESS_DENIED\r\nSet-Cookie: pwned=1'],
  ['小写', 'egress_domain_denied'],
  ['超长', 'A'.repeat(65)],
  ['特殊字符', 'EGRESS-DENIED<x>'],
  ['空串', ''],
];
for (const [label, code] of BAD_CODES) {
  test(`网关返回不合规 code（${label}）：替换为 ${INVALID_CODE_REPLACEMENT}，写替换日志，不回显不记原值`, async () => {
    stub.status = 403;
    stub.body = { error: { code, message: 'denied', requestId: UUID }, tenantId: 'plant-a' };
    await withProxy(stubPort, async ({ port, logs }) => {
      for (const send of [httpReq, connectReq]) {
        logs.length = 0;
        const r = await send(port);
        assert.equal(r.status, 403);
        assertNoInjectedHeaders(r);
        assert.equal(header(r, 'x-eaagp-egress'), INVALID_CODE_REPLACEMENT);
        assert.equal(header(r, 'x-request-id'), UUID, 'compliant requestId passes through unchanged');
        assert.ok(!r.raw.includes('pwned'));
        assert.equal(logs.length, 2, JSON.stringify(logs));
        assertReplacementLog(logs[0], [['code', code]]);
        assertDecisionLog(logs[1]);
        assert.equal(logs[1].code, INVALID_CODE_REPLACEMENT);
        assert.equal(logs[0].requestId, UUID);
        if (code) assert.ok(!JSON.stringify(logs).includes(code), 'raw value must not be logged');
      }
    });
  });
}

test('requestId 与 code 同时不合规：一行替换日志列出两个字段', async () => {
  stub.status = 403;
  stub.body = { error: { code: 'x\r\ny', requestId: 'a\r\nb' } };
  await withProxy(stubPort, async ({ port, logs }) => {
    const r = await connectReq(port);
    assert.equal(r.status, 403);
    assertNoInjectedHeaders(r);
    assert.equal(header(r, 'x-eaagp-egress'), INVALID_CODE_REPLACEMENT);
    assert.match(header(r, 'x-request-id'), LOCAL_RID);
    assert.equal(logs.length, 2);
    assertReplacementLog(logs[0], [['requestId', 'a\r\nb'], ['code', 'x\r\ny']]);
  });
});

for (const rid of [UUID, `proxy-${UUID}`, 'req-1a']) {
  test(`合规值原样透传（requestId=${rid}，code=EGRESS_DOMAIN_DENIED），无替换日志`, async () => {
    stub.status = 403;
    stub.body = { error: { code: 'EGRESS_DOMAIN_DENIED', requestId: rid }, tenantId: 'plant-a' };
    await withProxy(stubPort, async ({ port, logs }) => {
      for (const send of [httpReq, connectReq]) {
        logs.length = 0;
        const r = await send(port);
        assert.equal(r.status, 403);
        assert.equal(header(r, 'x-eaagp-egress'), 'EGRESS_DOMAIN_DENIED');
        assert.equal(header(r, 'x-request-id'), rid);
        assert.equal(logs.length, 1);
        assertDecisionLog(logs[0]);
        assert.equal(logs[0].requestId, rid);
      }
    });
  });
}

test('放行但 requestId 不合规：仍按网关判定放行（替换不改变判定），日志 requestId 为替换值', async () => {
  stub.status = 200;
  stub.body = { allowed: true, pinnedIp: '93.184.216.34', requestId: 'ok\r\nx-evil: 1', tenantId: 'plant-a' };
  await withProxy(stubPort, async ({ port, logs }) => {
    const r = await httpReq(port);
    assert.equal(r.status, 200);
    assert.equal(logs.length, 2);
    assertReplacementLog(logs[0], [['requestId', 'ok\r\nx-evil: 1']]);
    assert.equal(logs[1].code, 'EGRESS_ALLOWED');
    assert.equal(logs[1].allowed, true);
    assert.match(logs[1].requestId, LOCAL_RID);
    assert.equal(logs[1].requestId, logs[0].requestId);
  });
});
