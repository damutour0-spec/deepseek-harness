#!/usr/bin/env node
// ============================================================================
// Wave 4 W4-B — Isolated Loopback Deterministic OpenAI-Compatible Stub
// ============================================================================
// Binds strictly to 127.0.0.1 ephemeral port (zero outbound internet, zero real API key).
// Supports configurable real read-only QMS productNo & ERP workOrderNo for F1=Option A.
// NEVER claims real commercial LLM or production acceptance.
// ============================================================================
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export const W4B_LLM_DRIVER = 'isolated-deterministic-openai-stub';
export const DEFAULT_MODEL_ID = 'w4b-deterministic-model';

export function buildPlannedToolCalls({
  qmsProductNo = process.env.W4B_SAMPLE_QMS_PRODUCT_NO || 'P-QMS-1001',
  erpWorkOrderNo = process.env.W4B_SAMPLE_ERP_WORK_ORDER_NO || 'WO-MOCK-KITTED-001',
} = {}) {
  return Object.freeze([
    {
      name: 'mcp__qms__qms_search_quality_records_1fd2ccbc2400',
      arguments: { productNo: String(qmsProductNo) },
    },
    {
      name: 'mcp__erp__erp_query_work_order_0a27ca4f842a',
      arguments: { workOrderNo: String(erpWorkOrderNo) },
    },
  ]);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function availableToolNames(request) {
  const tools = Array.isArray(request?.tools) ? request.tools : [];
  return new Set(
    tools
      .map((item) => item?.function?.name ?? item?.name ?? '')
      .filter((name) => typeof name === 'string' && name.length > 0),
  );
}

function alreadyCalledToolNames(request) {
  const called = new Set();
  const messages = Array.isArray(request?.messages) ? request.messages : [];
  for (const msg of messages) {
    if (msg?.role === 'assistant' && Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) {
        const name = tc?.function?.name;
        if (typeof name === 'string' && name) called.add(name);
      }
    }
  }
  return called;
}

export async function startDeterministicOpenAiStub(options = {}) {
  const host = '127.0.0.1'; // Hardcoded loopback only — NEVER bind 0.0.0.0
  const port = Number.isInteger(options.port) ? options.port : 0;
  const modelId = String(options.modelId ?? DEFAULT_MODEL_ID);
  const plannedCalls = Array.isArray(options.plannedCalls) && options.plannedCalls.length > 0
    ? options.plannedCalls
    : buildPlannedToolCalls({
      qmsProductNo: options.qmsProductNo,
      erpWorkOrderNo: options.erpWorkOrderNo,
    });

  let turnCounter = 0;
  const requestSummaries = [];
  const emittedToolCalls = [];

  const server = createServer(async (req, res) => {
    const urlPath = String(req.url ?? '').split('?')[0];
    if (req.method === 'GET' && (urlPath === '/health' || urlPath === '/healthz')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, llmDriver: W4B_LLM_DRIVER, loopbackOnly: true }));
      return;
    }
    if (req.method === 'GET' && (urlPath === '/models' || urlPath === '/v1/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        object: 'list',
        data: [{ id: modelId, object: 'model', owned_by: W4B_LLM_DRIVER }],
      }));
      return;
    }
    if (req.method !== 'POST' || !urlPath.endsWith('/chat/completions')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `unsupported path: ${req.method} ${urlPath}` } }));
      return;
    }

    const rawBody = await readBody(req);
    let body = {};
    try {
      body = JSON.parse(rawBody);
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid JSON body' } }));
      return;
    }

    turnCounter += 1;
    const exposed = availableToolNames(body);
    const called = alreadyCalledToolNames(body);
    const nextPlan = plannedCalls.find((plan) => exposed.has(plan.name) && !called.has(plan.name)) ?? null;

    const id = `chatcmpl-w4b-stub-${turnCounter}`;
    const created = Math.floor(Date.now() / 1000);
    const reqModel = String(body.model ?? modelId);
    const isStream = body.stream !== false;

    requestSummaries.push({
      turn: turnCounter,
      path: urlPath,
      stream: isStream,
      model: reqModel,
      messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
      exposedToolCount: exposed.size,
      exposedMcpTools: [...exposed].filter((n) => n.startsWith('mcp__')).sort(),
      action: nextPlan ? `tool_call:${nextPlan.name}` : 'final_stop',
    });

    if (nextPlan) {
      emittedToolCalls.push({
        turn: turnCounter,
        callId: `call_w4b_${turnCounter}`,
        name: nextPlan.name,
        arguments: nextPlan.arguments,
      });
    }

    if (!isStream) {
      const responsePayload = nextPlan
        ? {
            id,
            object: 'chat.completion',
            created,
            model: reqModel,
            choices: [{
              index: 0,
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{
                  id: `call_w4b_${turnCounter}`,
                  type: 'function',
                  function: {
                    name: nextPlan.name,
                    arguments: JSON.stringify(nextPlan.arguments),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
            usage: { prompt_tokens: 16, completion_tokens: 16, total_tokens: 32 },
          }
        : {
            id,
            object: 'chat.completion',
            created,
            model: reqModel,
            choices: [{
              index: 0,
              message: {
                role: 'assistant',
                content: `W4B_DETERMINISTIC_STUB_FINAL (llmDriver=${W4B_LLM_DRIVER}): executed ${emittedToolCalls.length} governed read-only MCP tool call(s).`,
              },
              finish_reason: 'stop',
            }],
            usage: { prompt_tokens: 24, completion_tokens: 24, total_tokens: 48 },
          };
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' });
      res.end(JSON.stringify(responsePayload));
      return;
    }

    const base = { id, object: 'chat.completion.chunk', created, model: reqModel };
    const chunks = nextPlan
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
                  id: `call_w4b_${turnCounter}`,
                  type: 'function',
                  function: {
                    name: nextPlan.name,
                    arguments: JSON.stringify(nextPlan.arguments),
                  },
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
              delta: {
                role: 'assistant',
                content: `W4B_DETERMINISTIC_STUB_FINAL (llmDriver=${W4B_LLM_DRIVER}): executed ${emittedToolCalls.length} governed read-only MCP tool call(s).`,
              },
              finish_reason: null,
            }],
          },
          { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
        ];

    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    for (const chunk of chunks) {
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    }
    res.write(`data: ${JSON.stringify({
      ...base,
      choices: [],
      usage: { prompt_tokens: 16, completion_tokens: 16, total_tokens: 32 },
    })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const addr = server.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : port;

  return {
    llmDriver: W4B_LLM_DRIVER,
    host,
    port: boundPort,
    baseURL: `http://${host}:${boundPort}`,
    requestSummaries,
    emittedToolCalls,
    async close() {
      await new Promise((resolve) => {
        try { server.closeAllConnections?.(); } catch { /* ignore */ }
        server.close(() => resolve());
      });
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const portArgIdx = process.argv.indexOf('--port');
  const port = portArgIdx >= 0 ? Number(process.argv[portArgIdx + 1] ?? 0) : 0;
  const stub = await startDeterministicOpenAiStub({ port });
  console.log(JSON.stringify({
    event: 'w4b.openai_stub.listening',
    llmDriver: stub.llmDriver,
    baseURL: stub.baseURL,
    loopbackOnly: true,
    realApiKeyUsed: false,
  }));
  const shutdown = async () => {
    await stub.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
