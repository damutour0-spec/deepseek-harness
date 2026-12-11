/**
 * MCP 网关：从本体模型自动派生工具并暴露为 MCP 服务器
 * 形态 A（v2 方案 3.4）：本体引擎封装为 MCP 服务器，DSH 用 dsh-mcp-client 接入。
 * 工具名：mcp__ontology__query_<fn> / mcp__ontology__action_<act>（types.toolName）
 * 依赖：@modelcontextprotocol/sdk、zod、js-yaml
 * 运行：npx tsx src/gateway.ts --model ontology.yaml
 */

import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { OntologyModel, FunctionType, ActionType, PropertyType, toolName } from './types';
import { OntologyEngine, ObjectStore, CallContext } from './engine';

// ── 参数类型 → zod schema（工具输入 schema 由模型自动生成） ─────────────
function zodType(t: PropertyType, required: boolean): z.ZodType {
  const base =
    t === 'string' ? z.string()
    : t === 'number' ? z.number()
    : t === 'boolean' ? z.boolean()
    : t === 'date' || t === 'datetime' ? z.string() // ISO 日期字符串
    : z.array(z.any());
  return required ? base : base.optional();
}

function inputSchema(fn: { params: Array<{ name: string; type: PropertyType; required: boolean }> }) {
  const shape: Record<string, z.ZodType> = {};
  for (const p of fn.params) shape[p.name] = zodType(p.type, p.required);
  return z.object(shape);
}

// ── MCP 网关 ─────────────────────────────────────────────────────────────
export class OntologyGateway {
  private server: McpServer;
  private engine: OntologyEngine;

  constructor(model: OntologyModel, private resolveCtx: () => CallContext) {
    // TODO(impl): 按环境装配 ObjectStore（DATABASE_URL）
    const store = new ObjectStore(process.env.DATABASE_URL ?? '');
    this.engine = new OntologyEngine(model, store, {
      approval: async (req, ctx) => {
        // TODO(impl): 对接 DSH approval seam（approval/asked → decided 事件）
        // 或企业审批中心（钉钉/飞书/邮件工单），返回 allowed/rejected
        void req; void ctx;
        return { decision: 'unavailable' }; // fail-closed（v2：无应答者即拒绝）
      },
      audit: async (evt) => {
        // TODO(impl): 审计双写：本体 Action 日志（ES/SIEM）+ 关联 DSH 会话事件
        console.log('[audit]', JSON.stringify(evt));
      },
    });

    this.server = new McpServer({
      name: 'ontology-gateway',
      version: model.meta.version,
    });
    this.registerFunctions(model.functions);
    this.registerActions(model.actions);
  }

  /** 只读函数 → query__* 工具（schema 由模型派生） */
  private registerFunctions(functions: FunctionType[]) {
    for (const fn of functions) {
      const name = toolName('query', fn.name);
      this.server.registerTool(
        name,
        { title: fn.name, description: fn.description ?? fn.name },
        inputSchema(fn),
        async (args) => {
          const ctx = this.resolveCtx();
          const result = await this.engine.functions.execute(fn, args, ctx);
          return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
        },
      );
    }
  }

  /** 写动作 → action__* 工具（五段管线在引擎内） */
  private registerActions(actions: ActionType[]) {
    for (const act of actions) {
      const name = toolName('action', act.name);
      this.server.registerTool(
        name,
        { title: act.name, description: act.description ?? act.name },
        inputSchema(act),
        async (args) => {
          const ctx = this.resolveCtx();
          const outcome = await this.engine.actions.execute(act, args, ctx);
          return { content: [{ type: 'text' as const, text: JSON.stringify(outcome) }] };
        },
      );
    }
  }

  async start(transport: 'stdio' | 'http', port?: number) {
    if (transport === 'stdio') {
      // dsh-mcp-client 默认形态：stdio 子进程
      const t = new StdioServerTransport();
      await this.server.connect(t);
    } else {
      // streamable-http 形态：供远程网关部署
      const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      void t; void port;
      // TODO(impl): 挂到 http server（express/fastify + POST /mcp 路由）
      throw new Error('http transport: TODO(impl) 接入 web 框架');
    }
  }
}

// ── CLI 入口 ──────────────────────────────────────────────────────────────
async function main() {
  const modelPath =
    process.argv.indexOf('--model') !== -1
      ? process.argv[process.argv.indexOf('--model') + 1]
      : 'ontology.yaml';
  const model = load(readFileSync(modelPath, 'utf8')) as OntologyModel;

  // TODO(impl): resolveCtx 从 DSH 会话透传（用户身份/角色/租户）。
  // 形态 A 下建议：stdio env 注入 DSH_USER_ID/DSH_ROLES，或走 HTTP header。
  const ctx: CallContext = {
    userId: process.env.DSH_USER_ID ?? 'unknown',
    sessionId: process.env.DSH_SESSION_ID ?? 'unknown',
    agentId: process.env.DSH_AGENT_ID ?? 'unknown',
    roles: (process.env.DSH_ROLES ?? '').split(',').filter(Boolean),
    workspaceTenant: process.env.DSH_TENANT ?? 'default',
  };

  const gateway = new OntologyGateway(model, () => ctx);
  await gateway.start('stdio');
}

main();
