/**
 * EAAGP-PHASE2-P0 / task-68：ERP MCP stdio 传输（DSH / 本地进程）。
 *
 * 用途：DSH（或任意 MCP 客户端）以子进程方式拉起本 server：
 *   node governance/dist/integrations/erp-mcp-stdio.js
 *   （开发态：node --import tsx governance/src/integrations/erp-mcp-stdio.ts）
 * 协议：newline-delimited JSON-RPC 2.0（MCP stdio transport）；stdout 只写协议帧，stderr 只写日志。
 *
 * 身份（服务端认证上下文，不来自 MCP 请求体）：
 *   - stdio 进程由受信 supervisor（DSH）拉起，actor 通过**进程环境**注入：
 *     `ERP_MCP_ACTOR_KIND`（human/node/service/runtime，默认 service）、`ERP_MCP_ACTOR_SUBJECT`、
 *     `ERP_MCP_ACTOR_TENANT`、`ERP_MCP_ACTOR_ROLES`（逗号分隔）；
 *   - 缺 subject/tenant → tools/call 一律 fail-closed（`AUTHORIZATION_UNAVAILABLE`），
 *     `initialize`/`tools/list` 仍可发现工具；
 *   - 决策落库需要 `DATABASE_URL`（`policy` + `authorization_decisions`）；缺失时工具调用 fail-closed，
 *     **不降级为内存/假决策**。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §4.7。
 */
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { Pool } from 'pg';
import { createErpMcpRuntime, type ErpMcpRuntime } from './erp-mcp-http.js';
import { toJsonRpcError, type ErpMcpJsonRpcResponse, type ErpMcpServer } from './erp-mcp-server.js';
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import type { ErpActor, ErpActorKind } from './erp-types.js';

/** 单行上限（防坏客户端一行打爆内存；MCP 帧应远小于此）。 */
export const ERP_MCP_STDIO_MAX_LINE_BYTES = 4 * 1024 * 1024;

const ACTOR_KINDS: readonly ErpActorKind[] = Object.freeze(['human', 'node', 'service', 'runtime']);

export interface ErpMcpStdioRuntime {
  runtime: ErpMcpRuntime;
  actor: ErpActor | null;
  /** 未配置 actor 时的原因（诊断/日志，不含秘密）。 */
  actorProblem: string | null;
}

/** 从进程环境解析 stdio actor；非法 kind 直接配置错误（不静默降级）。 */
export function erpActorFromEnv(env: NodeJS.ProcessEnv = process.env): { actor: ErpActor | null; problem: string | null } {
  const subject = String(env.ERP_MCP_ACTOR_SUBJECT ?? '').trim();
  const tenant = String(env.ERP_MCP_ACTOR_TENANT ?? '').trim();
  const rawKind = String(env.ERP_MCP_ACTOR_KIND ?? 'service').trim().toLowerCase() || 'service';
  if (!ACTOR_KINDS.includes(rawKind as ErpActorKind)) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, `ERP_MCP_ACTOR_KIND must be one of ${ACTOR_KINDS.join('/')}`, {
      details: { value: rawKind },
    });
  }
  if (!subject || !tenant) {
    return { actor: null, problem: 'ERP_MCP_ACTOR_SUBJECT and ERP_MCP_ACTOR_TENANT are required for tool calls' };
  }
  const roles = String(env.ERP_MCP_ACTOR_ROLES ?? '')
    .split(',')
    .map((role) => role.trim())
    .filter(Boolean);
  return { actor: { subjectId: subject, tenantId: tenant, kind: rawKind as ErpActorKind, roles }, problem: null };
}

/** 构建 stdio 运行时（DB 缺失 → 工具调用 fail-closed；initialize/tools/list 仍可用）。 */
export function createErpMcpStdioRuntime(options: {
  env?: NodeJS.ProcessEnv;
  db?: Parameters<typeof createErpMcpRuntime>[0]['db'];
  nodeEnv?: string;
} = {}): ErpMcpStdioRuntime {
  const env = options.env ?? process.env;
  const { actor, problem } = erpActorFromEnv(env);
  const runtime = createErpMcpRuntime({
    db: options.db ?? null,
    env,
    nodeEnv: options.nodeEnv,
  });
  return { runtime, actor, actorProblem: problem };
}

export interface ErpMcpStdioOptions {
  server: ErpMcpServer;
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
  actor: ErpActor | null;
  /** 每帧 requestId 前缀（决策行 request_id 可追溯；默认 `mcp-stdio`）。 */
  requestIdPrefix?: string;
  maxLineBytes?: number;
}

function writeFrame(output: NodeJS.WritableStream, frame: ErpMcpJsonRpcResponse | ErpMcpJsonRpcResponse[]): void {
  output.write(`${JSON.stringify(frame)}\n`);
}

/** stdio 读循环：逐行 JSON-RPC（支持 batch），响应原序写回；空行忽略；EOF 结束。 */
export async function runErpMcpStdio(options: ErpMcpStdioOptions): Promise<void> {
  const maxLineBytes = options.maxLineBytes ?? ERP_MCP_STDIO_MAX_LINE_BYTES;
  const prefix = options.requestIdPrefix ?? 'mcp-stdio';
  const lines = createInterface({ input: options.input, crlfDelay: Infinity });
  let counter = 0;
  try {
    for await (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (Buffer.byteLength(line, 'utf8') > maxLineBytes) {
        writeFrame(options.output, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: `Invalid Request: frame exceeds ${maxLineBytes} bytes` },
        });
        continue;
      }
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        writeFrame(options.output, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        continue;
      }
      counter += 1;
      const context = { actor: options.actor, requestId: `${prefix}:${counter}` };
      let response: ErpMcpJsonRpcResponse | ErpMcpJsonRpcResponse[] | null;
      try {
        response = await options.server.handle(message, context);
      } catch (error) {
        response = toJsonRpcError(null, error);
      }
      if (response) writeFrame(options.output, response);
    }
  } finally {
    lines.close();
  }
}

/** 入口判定：仅当本模块被直接 `node .../erp-mcp-stdio.js|ts` 执行时启动（import 不启动）。 */
export function isStdioEntryPoint(entry: string | undefined = process.argv[1]): boolean {
  if (!entry) return false;
  try {
    if (pathToFileURL(entry).href === import.meta.url) return true;
  } catch {
    // 非法路径不提前返回：仍按 basename 兜底（不抛错）。
  }
  // Windows/容器路径差异兜底：以文件名识别（只用于本入口自身的两种编译产物）。
  const name = basename(entry.replace(/\\/g, '/'));
  return name === 'erp-mcp-stdio.js' || name === 'erp-mcp-stdio.ts';
}

/** 生产入口：连接 DATABASE_URL → 构建 runtime → stdio 循环；退出前关闭连接池。 */
export async function mainErpMcpStdio(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const databaseUrl = String(env.DATABASE_URL ?? '').trim();
  const pool = databaseUrl ? new Pool({ connectionString: databaseUrl }) : null;
  const { runtime, actor, actorProblem } = createErpMcpStdioRuntime({ env, db: pool });
  process.stderr.write(
    `[eaagp-erp-mcp] stdio server ready: mode=${runtime.adapter.mode} server=${runtime.server.serverInfo.name}@${runtime.server.serverInfo.version}`
    + ` actor=${actor ? `${actor.kind}:${actor.subjectId}@${actor.tenantId}` : 'missing'}`
    + ` decisions=${pool ? 'database' : 'missing-database'}`
    + `${actorProblem ? ` (${actorProblem})` : ''}\n`,
  );
  try {
    await runErpMcpStdio({ server: runtime.server, input: process.stdin, output: process.stdout, actor });
  } finally {
    await runtime.close().catch(() => {});
    await pool?.end().catch(() => {});
  }
}

if (isStdioEntryPoint()) {
  mainErpMcpStdio().catch((error: unknown) => {
    const erpError = error instanceof ErpError ? error : null;
    process.stderr.write(`[eaagp-erp-mcp] fatal: ${erpError ? `${erpError.code}: ${erpError.message}` : String((error as Error)?.message ?? error)}\n`);
    process.exitCode = 1;
  });
}
