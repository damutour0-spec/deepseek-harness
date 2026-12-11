// E3-7 P0 #3：mTLS transport 的 ARTIFACT 下载必须保留原始字节。
// transportRequest 仍共享给 agent / resident；bytes() 是新增能力，text()/json() 行为不变。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { transportRequest } from '../transport.mjs';

async function withServer(handler, run) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const { port } = server.address();
    return await run(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('transportRequest：bytes() 返回原始二进制（非 UTF-8 字节不被字符串拼接破坏）', async () => {
  const payload = Buffer.from([0x00, 0xff, 0x80, 0x41, 0x0a, 0xc3, 0x28]);
  await withServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-eaagp-content-digest': 'sha256:' + '0'.repeat(64) });
    res.end(payload);
  }, async (base) => {
    const response = await transportRequest(`${base}/api/v1/market/sessions/ses.1/entries/skill.1/content`, {}, {});
    assert.equal(response.status, 200);
    assert.equal(response.ok, true);
    assert.equal(response.headers['x-eaagp-content-digest'], 'sha256:' + '0'.repeat(64));
    assert.deepEqual(await response.bytes(), payload);
  });
});

test('transportRequest：JSON 调用方行为保持（text/json 仍可用）', async () => {
  const body = { message: '中文 evidence', ok: true };
  await withServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }, async (base) => {
    const response = await transportRequest(`${base}/healthz`, {}, {});
    assert.deepEqual(await response.json(), body);
    assert.equal(await response.text(), JSON.stringify(body));
  });
});

test('transportRequest：非 2xx 仍返回 bytes 供调用方解析错误体', async () => {
  await withServer((req, res) => {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'SESSION_ENTRY_NOT_FOUND' } }));
  }, async (base) => {
    const response = await transportRequest(`${base}/missing`, {}, {});
    assert.equal(response.ok, false);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: { code: 'SESSION_ENTRY_NOT_FOUND' } });
  });
});
