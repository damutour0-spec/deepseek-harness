/**
 * EAAGP-PHASE2-P0 / task-68：ERP MCP Server（JSON-RPC 2.0，传输无关）。
 *
 * 背景（task-67 遗留缺口 1）：task-67 只有库面 `listTools/callTool`，没有 MCP 传输。
 * 本模块实现 MCP 协议子集，供两种传输复用：
 *   - `erp-mcp-http.ts`：生产 Fastify `POST /api/v1/integrations/erp/mcp`（JSON 响应）；
 *   - `erp-mcp-stdio.ts`：DSH/本地 stdio（newline-delimited JSON-RPC）。
 *
 * 协议（MCP 2025-06-18 / 2025-03-26 / 2024-11-05 子集）：
 *   initialize → notifications/initialized → tools/list → tools/call；ping；
 *   未知方法 → JSON-RPC -32601；非法请求 → -32600。
 *   server→client 通知不实现（无 `listChanged`），GET SSE 由 HTTP 传输返回 405。
 *
 * 授权（Ontology 注入 ≠ 授权）：
 *   - **每个 tools/call 都先过工具级 PDP**（`ErpToolAuthorizer`，action=`erp.tool.invoke`，
 *     resource=`erp-tool:<toolName>`），读/写工具一致；
 *   - 工具级 Decision 写入 `authorization_decisions`（`ErpDecisionRecorder`）；
 *   - 未注入 authorizer/recorder → 一律 fail-closed（`ERP_AUTHORIZATION_UNAVAILABLE`），
 *     不会因为"工具存在"而放行；
 *   - 写工具随后还经 Adapter 内写门 PDP + 审批 + 幂等 + 审计（task-67 既有链）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §4.7。
 */
import {
  ERP_MCP_SERVER_NAME,
  ERP_MCP_SERVER_VERSION,
  ERP_MCP_TOOL_DEFINITIONS,
  ERP_MCP_TOOL_NAMES,
  erpToolResultWithMode,
  type ErpAdapter,
  type ErpMcpToolDefinition,
  type ErpMcpToolName,
  type ErpMcpToolResult,
} from './erp-adapter.js';
import { ERP_TOOL_ACTION, type ErpDecisionRecorder, type ErpToolAuthorizer } from './erp-decisions.js';
import { ERP_ERROR_CODES, ErpError, toErpError } from './erp-errors.js';
import type { ErpActor } from './erp-types.js';
import type { RuntimeActor } from '../runtime-identity/audit.js';
import {
  invokeGrantStopDecisionHook,
  type GrantStopDecisionHook,
} from '../delivery/session-grant-decision.js';

/** 生产 HTTP 传输路径（`index.ts` 生产装配注册；客户端按此 POST JSON-RPC）。 */
export const ERP_MCP_HTTP_PATH = '/api/v1/integrations/erp/mcp';

/** 本 server 支持的最新 MCP 协议版本。 */
export const ERP_MCP_PROTOCOL_VERSION = '2025-06-18';
export const ERP_MCP_SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = Object.freeze([
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);

export type ErpMcpJsonRpcId = string | number | null;

export interface ErpMcpJsonRpcRequest {
  jsonrpc: '2.0';
  id?: ErpMcpJsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface ErpMcpJsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export type ErpMcpJsonRpcResponse =
  | { jsonrpc: '2.0'; id: ErpMcpJsonRpcId; result: Record<string, unknown> }
  | { jsonrpc: '2.0'; id: ErpMcpJsonRpcId; error: ErpMcpJsonRpcError };

/** MCP `tools/list` 工具声明（工具名/schema/注解与契约 §4.1 一致；`_meta` 标注读/写）。 */
export interface ErpMcpToolListing {
  name: string;
  title: string;
  description: string;
  inputSchema: ErpMcpToolDefinition['inputSchema'];
  annotations: ErpMcpToolDefinition['annotations'];
  _meta: { 'eaagp/write': boolean; 'eaagp/toolKind': 'read' | 'write' };
}

/** 一次 `tools/call` 的服务端认证上下文；actor 必须由传输层从服务端身份派生。
 *  stdio 进程未配置 actor 时为 null（此时 tools/call fail-closed，initialize/tools/list 仍可用）。 */
export interface ErpMcpCallContext {
  actor: ErpActor | null;
  requestId: string;
  approvalId?: string | null;
  /**
   * GAPC-P0-05：本次工具调用所依据的权威 Grant id（传输层从已验证 RIT/会话派生）。
   * 缺省时回退 `runtimeActor.grantId`；两者都没有 → 无 Grant 上下文（legacy 路径）。
   */
  grantId?: string | null;
  /**
   * P1-7：RIT 认证上下文派生的审计 actor 六字段。
   * 由传输层从已验签的 RIT + SessionManifest 派生；legacy/human 路径为 null。
   */
  runtimeActor?: RuntimeActor | null;
}

export interface ErpMcpServerOptions {
  adapter: ErpAdapter;
  /** 工具门 PDP；缺省 → tools/call 一律 AUTHORIZATION_UNAVAILABLE（fail-closed）。 */
  authorizer?: ErpToolAuthorizer | null;
  /** 工具门 Decision 落库；缺省 → tools/call 一律 AUTHORIZATION_UNAVAILABLE（fail-closed）。 */
  decisions?: ErpDecisionRecorder | null;
  /**
   * GAPC-P0-07 B 侧：工具门得到 STOP DENY Decision 后，调用与 `session-api` 相同的消费路径
   * （终止对应 Session/Lease + 提交 RUN 收尾）。缺省 null → 仅保留 Decision 记录，不自动消费
   * （低层/单元测试/未接消费器的嵌入方可显式注入；生产 HTTP 装配由 `registerErpMcpRoutes` 注入）。
   */
  onGrantStopDecision?: GrantStopDecisionHook | null;
  serverInfo?: { name?: string; version?: string };
  instructions?: string;
}

export interface ErpMcpServer {
  readonly adapter: ErpAdapter;
  readonly serverInfo: { name: string; version: string };
  listTools(): ErpMcpToolListing[];
  /** 已授权工具调用（传输层直接调用时用；与 `tools/call` 同语义）。 */
  callTool(name: string, args: Record<string, unknown> | null | undefined, context: ErpMcpCallContext): Promise<ErpMcpToolResult>;
  /** 处理一条/一批 JSON-RPC 消息；通知返回 null。 */
  handle(message: unknown, context: ErpMcpCallContext): Promise<ErpMcpJsonRpcResponse | ErpMcpJsonRpcResponse[] | null>;
  close(): Promise<void>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const toolKindOf = (tool: ErpMcpToolDefinition): 'read' | 'write' => (tool.write ? 'write' : 'read');

/** MCP `tools/list` 声明（顺序稳定：与 `ERP_MCP_TOOL_NAMES` 一致）。 */
export function erpMcpToolListings(): ErpMcpToolListing[] {
  return ERP_MCP_TOOL_DEFINITIONS.map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: tool.annotations,
    _meta: { 'eaagp/write': tool.write, 'eaagp/toolKind': toolKindOf(tool) },
  }));
}

const errorResult = (error: ErpError): ErpMcpToolResult => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify({ error: error.toJSON() }) }],
  structuredContent: { error: error.toJSON() },
});

const jsonRpcError = (id: ErpMcpJsonRpcId, code: number, message: string, data?: unknown): ErpMcpJsonRpcResponse => ({
  jsonrpc: '2.0',
  id,
  error: data === undefined ? { code, message } : { code, message, data },
});

const jsonRpcResult = (id: ErpMcpJsonRpcId, result: Record<string, unknown>): ErpMcpJsonRpcResponse => ({
  jsonrpc: '2.0',
  id,
  result,
});

/** 授权拒绝错误码：PDP 不可用 → 503；策略拒绝 → 403 `ERP_TOOL_DENIED`。 */
function denialError(
  name: string,
  reasonCode: string,
  decisionId: string,
  details: Record<string, unknown> = {},
): ErpError {
  const unavailable = reasonCode === 'AUTHORIZATION_UNAVAILABLE' || reasonCode === 'AUTHENTICATION_REQUIRED';
  const code = unavailable ? ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE : ERP_ERROR_CODES.TOOL_DENIED;
  return new ErpError(code, `ERP tool ${name} was not authorized (${reasonCode})`, {
    details: { toolName: name, reasonCode, decisionId: decisionId || null, ...details },
  });
}

const DEFAULT_INSTRUCTIONS = [
  'EAAGP ERP MCP server（P0-7 / task-68）。',
  '工具：erp.query_work_order / erp.query_work_order_materials / erp.query_inventory_availability（只读）、',
  'eaagp.check_kitting（内部计算）、erp.update_work_order_status（写；PDP+非自审审批+幂等）。',
  '写入为两阶段：target="release" 发放 sfb04 1→2（默认）；target="issue4" 发料 2/3→4。',
  '发放/发料是高风险写：必须由 Human 明确回复“发放/确认发放”后才可调用；齐套结论不构成授权。',
  '默认 mock 模式：输出带 adapterMode="mock" + fixture，不得作为真实 ERP 验收。',
  '每次调用都经 PDP 工具授权并落 authorization_decisions；Ontology 注入不是授权。',
].join('');

export function createErpMcpServer(options: ErpMcpServerOptions): ErpMcpServer {
  const adapter = options.adapter;
  const authorizer = options.authorizer ?? null;
  const decisions = options.decisions ?? null;
  const grantStopHook = options.onGrantStopDecision ?? null;
  const serverInfo = {
    name: options.serverInfo?.name ?? ERP_MCP_SERVER_NAME,
    version: options.serverInfo?.version ?? ERP_MCP_SERVER_VERSION,
  };
  const tools = ERP_MCP_TOOL_DEFINITIONS;
  const toolByName = new Map(tools.map((tool) => [tool.name, tool]));

  async function authorizeToolCall(
    tool: ErpMcpToolDefinition,
    args: Record<string, unknown>,
    context: ErpMcpCallContext,
  ): Promise<
    | { kind: 'denied'; error: ErpError }
    | { kind: 'permitted'; decisionId: string; policyVersion: string; policyDigest: string }
  > {
    if (!context.actor) {
      return {
        kind: 'denied',
        error: new ErpError(
          ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE,
          `ERP tool ${tool.name} is not callable: no server-side actor is configured for this transport (fail-closed)`,
          { details: { toolName: tool.name, reasonCode: 'AUTHENTICATION_REQUIRED' } },
        ),
      };
    }
    if (!authorizer || !decisions) {
      return {
        kind: 'denied',
        error: new ErpError(
          ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE,
          `ERP tool ${tool.name} is not callable: the MCP server has no tool authorizer/decision store (fail-closed)`,
          { details: { toolName: tool.name, reasonCode: 'NO_TOOL_AUTHORIZER' } },
        ),
      };
    }
    const idempotencyKey = tool.write && typeof args.idempotencyKey === 'string' ? args.idempotencyKey : null;
    // GAPC-P0-05：Grant 上下文只取服务端派生的 RIT 会话/Manifest 值。
    const grantId = typeof context.grantId === 'string' && context.grantId.trim()
      ? context.grantId.trim()
      : (context.runtimeActor?.grantId ?? null);
    let decision;
    try {
      decision = await authorizer.authorize({
        actor: context.actor,
        toolName: tool.name,
        toolKind: toolKindOf(tool),
        requestId: context.requestId,
        idempotencyKey,
        grantId,
      });
    } catch {
      // 授权器异常 → 与 PDP 不可用同语义（fail-closed，不读不写）。
      decision = {
        effect: 'DENY' as const,
        reasonCode: 'AUTHORIZATION_UNAVAILABLE',
        decisionId: '',
        policyId: null,
        policyVersion: '',
        policyDigest: '',
        grantId,
        revocationEpoch: null,
        grantStatus: null,
        grantRevision: null,
        obligations: { approvalRequired: false },
      };
    }
    let recordedDecisionId: string | null = null;
    try {
      const recorded = await decisions.record({
        actor: context.actor,
        toolName: tool.name,
        toolKind: toolKindOf(tool),
        effect: decision.effect,
        reasonCode: decision.reasonCode,
        decisionId: decision.decisionId || null,
        policyId: decision.policyId ?? null,
        policyVersion: decision.policyVersion || null,
        policyDigest: decision.policyDigest || null,
        grantId: decision.grantId ?? grantId,
        revocationEpoch: decision.revocationEpoch ?? null,
        grantStatus: decision.grantStatus ?? null,
        grantRevision: decision.grantRevision ?? null,
        requestId: context.requestId,
        idempotencyKey,
        adapterMode: adapter.mode,
        obligations: { approvalRequired: decision.obligations?.approvalRequired === true },
        // P1-7：`authorization_decisions.environment.runtimeActor`（契约 §5）。
        runtimeActor: context.runtimeActor ?? null,
      });
      recordedDecisionId = recorded?.id ?? null;
    } catch (error) {
      // 决策证据落库失败 → 不能放行（也不假装成功）。
      return {
        kind: 'denied',
        error: new ErpError(
          ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE,
          'ERP tool authorization decision could not be recorded to authorization_decisions; the tool was not executed',
          { details: { toolName: tool.name, reasonCode: 'DECISION_STORE_UNAVAILABLE' }, cause: error },
        ),
      };
    }
    if (decision.effect !== 'PERMIT') {
      // GAPC-P0-07 B 侧：STOP DENY（`pol.grant.*` + `STOP_SESSION_AND_REVOKE_LEASE`）走同一消费
      // 路径；非 STOP / 旧 ALLOW / DENY_ONLY 不终止。消费失败不改写工具门拒绝语义。
      const sessionDecision = await invokeGrantStopDecisionHook(grantStopHook, {
        decisionId: recordedDecisionId ?? '',
        effect: decision.effect,
        reasonCode: decision.reasonCode,
        policyId: decision.policyId ?? null,
        grantId: decision.grantId ?? grantId,
        revocationEpoch: decision.revocationEpoch ?? null,
        tenantId: context.actor.tenantId,
        actor: `${context.actor.kind}.${context.actor.subjectId}`,
        origin: 'erp-tool-gate',
      });
      return {
        kind: 'denied',
        error: denialError(tool.name, decision.reasonCode, decision.decisionId, {
          policyId: decision.policyId ?? null,
          grantId: decision.grantId ?? grantId,
          revocationEpoch: decision.revocationEpoch ?? null,
          grantStatus: decision.grantStatus ?? null,
          authorizationDecisionId: recordedDecisionId,
          ...(sessionDecision ? { sessionDecision } : {}),
        }),
      };
    }
    return {
      kind: 'permitted',
      decisionId: decision.decisionId,
      policyVersion: decision.policyVersion,
      policyDigest: decision.policyDigest,
    };
  }

  async function callTool(
    name: string,
    rawArgs: Record<string, unknown> | null | undefined,
    context: ErpMcpCallContext,
  ): Promise<ErpMcpToolResult> {
    const toolName = String(name ?? '') as ErpMcpToolName;
    const tool = toolByName.get(toolName);
    if (!ERP_MCP_TOOL_NAMES.includes(toolName) || !tool) {
      return erpToolResultWithMode(
        errorResult(new ErpError(ERP_ERROR_CODES.TOOL_NOT_FOUND, `unknown ERP tool ${name}`)),
        adapter.mode,
      );
    }
    const args = isRecord(rawArgs) ? rawArgs : {};
    const gate = await authorizeToolCall(tool, args, context);
    // F-02：工具门拒绝也带 adapterMode/fixture（未触达 Adapter，fixture 恒为 null）。
    if (gate.kind === 'denied') return erpToolResultWithMode(errorResult(gate.error), adapter.mode);
    if (!context.actor) {
      return erpToolResultWithMode(
        errorResult(new ErpError(ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE, 'no server-side actor is configured')),
        adapter.mode,
      );
    }
    // F-03：把工具门 Decision 透传给读/计算工具审计（写工具仍用写门 Decision 落审计）。
    const result = await adapter.callTool(tool.name, args, {
      actor: context.actor,
      approvalId: context.approvalId ?? (typeof args.approvalId === 'string' ? args.approvalId : null),
      requestId: context.requestId,
      decisionId: gate.decisionId,
      policyVersion: gate.policyVersion,
      policyDigest: gate.policyDigest,
      // P1-7：工具审计带 actor 六字段（`erp_audit_event` expand 列）。
      ...(context.runtimeActor ? { runtimeActor: context.runtimeActor } : {}),
    });
    // F-02：成功路径同样统一 `_meta.adapterMode` + `fixture`（Adapter 已带，这里保证幂等/一致）。
    return erpToolResultWithMode(result, adapter.mode);
  }

  async function handleOne(message: unknown, context: ErpMcpCallContext): Promise<ErpMcpJsonRpcResponse | null> {
    if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return jsonRpcError(isRecord(message) && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : null, -32600, 'Invalid Request');
    }
    const id: ErpMcpJsonRpcId = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null;
    const method = message.method;
    const params = isRecord(message.params) ? message.params : {};

    if (method === 'initialize') {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const protocolVersion = ERP_MCP_SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : ERP_MCP_PROTOCOL_VERSION;
      return jsonRpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo,
        instructions: options.instructions ?? DEFAULT_INSTRUCTIONS,
      });
    }
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
    if (method === 'ping') return jsonRpcResult(id, {});
    if (method === 'tools/list') return jsonRpcResult(id, { tools: erpMcpToolListings() });
    if (method === 'tools/call') {
      const toolName = typeof params.name === 'string' ? params.name : '';
      if (!toolName) return jsonRpcError(id, -32602, 'Invalid params: tools/call requires a tool name');
      const args = isRecord(params.arguments) ? params.arguments : {};
      const result = await callTool(toolName, args, context);
      return jsonRpcResult(id, result as unknown as Record<string, unknown>);
    }
    return jsonRpcError(id, -32601, `Method not found: ${method}`);
  }

  return {
    adapter,
    serverInfo,
    listTools: () => erpMcpToolListings(),
    callTool,
    async handle(message, context) {
      if (Array.isArray(message)) {
        if (message.length === 0) return jsonRpcError(null, -32600, 'Invalid Request: empty batch');
        const responses: ErpMcpJsonRpcResponse[] = [];
        for (const item of message) {
          const response = await handleOne(item, context);
          if (response) responses.push(response);
        }
        return responses.length > 0 ? responses : null;
      }
      return handleOne(message, context);
    },
    async close() {
      await adapter.close();
    },
  };
}

/** 把 JSON-RPC 方法名映射为审计/日志标签（诊断用，不参与判定）。 */
export const ERP_MCP_METHODS: readonly string[] = Object.freeze([
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'tools/call',
]);

/** 未授权工具调用错误码（测试/契约防漂移）。 */
export const ERP_MCP_ERROR_CODES = Object.freeze({
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  UNAUTHORIZED: -32001,
  UNAVAILABLE: -32002,
  TOOL_ACTION: ERP_TOOL_ACTION,
});

/** 供传输层把任意错误收敛为 JSON-RPC error（不泄漏堆栈）。 */
export function toJsonRpcError(id: ErpMcpJsonRpcId, error: unknown, fallbackCode = -32603): ErpMcpJsonRpcResponse {
  const erpError = toErpError(error);
  return jsonRpcError(id, fallbackCode, 'ERP MCP request failed', erpError.toJSON());
}
