// task-75 本地端到端测试夹具：
//   - mock ERP MCP streamable-HTTP server（5 工具 + JWT bearer 校验）；
//   - mock OpenAI-compatible LLM server（第一轮返回指定工具调用，第二轮返回最终文本）。
// 仅测试使用，不代表真实治理面/ERP。端口均绑定 127.0.0.1。
import { createServer } from 'node:http';

const readBody = (req) => new Promise((resolve) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
});

const listen = (server) => new Promise((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve(server.address()));
});

const closeServer = (server) => new Promise((resolve) => {
  try { server.closeAllConnections?.(); } catch { /* older Node */ }
  server.close(() => resolve());
});

const toolDefinition = (name) => ({
  name,
  description: `mock ${name}`,
  inputSchema: {
    type: 'object',
    properties: { workOrderNo: { type: 'string' } },
    additionalProperties: true,
  },
  annotations: { readOnlyHint: !name.startsWith('erp.update') },
});

/**
 * Mock 治理面 ERP MCP HTTP 端点。
 * @param {{token?: string, toolNames: string[]}} options
 */
export async function startMockErpMcpServer({ token, toolNames }) {
  const requests = [];
  const calls = [];
  const tools = toolNames.map(toolDefinition);
  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    requests.push({
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization ?? null,
      body,
    });
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' });
      res.end();
      return;
    }
    if (token && req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    let frame;
    try { frame = JSON.parse(body); } catch {
      res.writeHead(400).end();
      return;
    }
    const messages = Array.isArray(frame) ? frame : [frame];
    const replies = [];
    for (const message of messages) {
      if (message.id === undefined) continue; // notification
      if (message.method === 'initialize') {
        replies.push({
          jsonrpc: '2.0',
          id: message.id,
          result: {
            protocolVersion: message.params?.protocolVersion ?? '2025-06-18',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'mock-eaagp-erp', version: '0.0.0' },
            instructions: 'Mock ERP MCP server for node-agent local e2e only.',
          },
        });
      } else if (message.method === 'tools/list') {
        replies.push({ jsonrpc: '2.0', id: message.id, result: { tools } });
      } else if (message.method === 'tools/call') {
        const name = message.params?.name;
        const args = message.params?.arguments ?? {};
        calls.push({ name, args });
        const payload = {
          adapterMode: 'mock',
          fixture: 'kitted',
          workOrder: {
            workOrderNo: args.workOrderNo ?? 'WO-MOCK-KITTED-001',
            type: '1',
            status: '2',
            productCode: 'P-MOCK-001',
            version: 'A',
            qty: 100,
            plannedStart: '2026-11-25',
            sourceOrderNo: 'SO-MOCK-001',
            sourceOrderLine: '1',
            materialListGenerated: true,
            line: 'L1',
          },
        };
        replies.push({
          jsonrpc: '2.0',
          id: message.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(payload) }],
            structuredContent: payload,
            isError: false,
          },
        });
      } else if (message.method === 'ping') {
        replies.push({ jsonrpc: '2.0', id: message.id, result: {} });
      } else {
        replies.push({
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32601, message: `unknown method ${message.method}` },
        });
      }
    }
    if (replies.length === 0) {
      res.writeHead(202).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(replies.length === 1 ? replies[0] : replies));
  });
  const address = await listen(server);
  return {
    url: `http://127.0.0.1:${address.port}/api/v1/integrations/erp/mcp`,
    requests,
    calls,
    close: () => closeServer(server),
  };
}

/**
 * Mock OpenAI-compatible chat completions server。
 * @param {{toolName: string, toolArguments: object}} options
 */
export async function startMockOpenAiServer({ toolName, toolArguments }) {
  const requests = [];
  let callCount = 0;
  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    requests.push({ method: req.method, url: req.url, body });
    if (req.method === 'GET' && String(req.url ?? '').endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-model', object: 'model' }] }));
      return;
    }
    if (req.method !== 'POST' || !String(req.url ?? '').includes('/chat/completions')) {
      res.writeHead(404).end();
      return;
    }
    let request = {};
    try { request = JSON.parse(body); } catch { /* 保持空对象 */ }
    callCount += 1;
    const shouldCallTool = callCount === 1
      && Array.isArray(request.tools)
      && request.tools.some((tool) => tool?.function?.name === toolName);
    const id = `chatcmpl-mock-${callCount}`;
    const created = Math.floor(Date.now() / 1000);
    const model = request.model ?? 'mock-model';
    const base = { id, object: 'chat.completion.chunk', created, model };
    const chunks = shouldCallTool
      ? [
        {
          ...base,
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                index: 0,
                id: `call_${callCount}`,
                type: 'function',
                function: { name: toolName, arguments: JSON.stringify(toolArguments) },
              }],
            },
            finish_reason: null,
          }],
        },
        { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
      ]
      : [
        {
          ...base,
          choices: [{
            index: 0,
            delta: { role: 'assistant', content: 'MOCK_LLM_FINAL: work order query completed.' },
            finish_reason: null,
          }],
        },
        { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      ];
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    for (const chunk of chunks) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    res.write(`data: ${JSON.stringify({
      ...base,
      choices: [],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
    })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });
  const address = await listen(server);
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => closeServer(server),
  };
}
