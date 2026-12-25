/**
 * EAAGP-PHASE2-P1 / P1-2：QMS MCP Server（mock 全链运行时；JSON-RPC 2.0，传输无关）。
 *
 * 链路（docs/contracts/phase2-p1-tool-model.md §6）：
 *   Agent tools/call
 *     → 本 server（Actor 由传输层服务端派生，不接受请求体自报身份）
 *     → SessionManifest 存在 + TOOL Entry(ref/version/digest) 匹配
 *     → Grant 工具能力精确版本
 *     → PDP 工具门：action=security.permissionRef，resource=<namespace>-tool:<runtimeToolName>
 *     → authorization_decisions 落行（PERMIT/DENY）
 *     → mock Adapter（只读）→ tool_invocations 落行（tenant/session/task/tool/decision/result/digest）
 *
 * 真实性边界：
 *   - `QMS_DB_MODE=mock`（默认）→ `adapterMode='mock'` + fixture，不是真实 QMS 验收；
 *   - `QMS_DB_MODE=mysql`（P1-14）→ `adapterMode='mysql'`，真实 MySQL 只读后端
 *     （`qms-mysql-adapter.ts`；本文件不感知 SQL/凭证，只经 Adapter 接口）；
 *   - 未实现 QMS 写工具；P1 只读。
 */
import { digestContent } from '../compiler.js';
import type { RuntimeActor } from '../runtime-identity/audit.js';
import type { ToolRuntimeBinding } from '../tools/tool-contract.js';
import { TOOL_ERROR_CODES, toolPdpBinding } from '../tools/tool-contract.js';
import {
  evaluateToolDecision,
  recordToolDecision,
  recordToolInvocation,
  type ToolActor,
} from '../tools/tool-invocation.js';
import {
  QMS_ERROR_CODES,
  QMS_PROTOCOL_VERSION,
  QMS_RESULT_SCHEMA_VERSION,
  QmsAdapterError,
  normalizeQmsQuery,
  type QmsQualityRecordAdapter,
  type QmsSearchResult,
} from './qms-tool-adapter.js';
import {
  invokeGrantStopDecisionHook,
  type GrantStopDecisionHook,
} from '../delivery/session-grant-decision.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

export const QMS_MCP_PROTOCOL_VERSION = QMS_PROTOCOL_VERSION;
export const QMS_MCP_SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = Object.freeze([
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);

export type QmsMcpJsonRpcId = string | number | null;

export interface QmsMcpJsonRpcRequest {
  jsonrpc: '2.0';
  id?: QmsMcpJsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface QmsMcpJsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export type QmsMcpJsonRpcResponse =
  | { jsonrpc: '2.0'; id: QmsMcpJsonRpcId; result: Record<string, unknown> }
  | { jsonrpc: '2.0'; id: QmsMcpJsonRpcId; error: QmsMcpJsonRpcError };

export interface QmsMcpToolListing {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  _meta: {
    'eaagp/write': false;
    'eaagp/toolKind': 'read';
    permissionRef: string;
    namespace: string;
    toolAssetId: string;
    toolAssetVersionId: string;
    contentDigest: string;
    contractDigest: string;
  };
}

export interface QmsMcpSessionContext {
  sessionId: string;
  sessionManifestId: string;
  taskRunId: string;
  /** GAPC-P0-05：SessionManifest 的权威 grant_id（服务端派生；PDP 据此读取市场 Grant 行）。 */
  grantId?: string | null;
  /** SessionManifest（至少含 entries[]）；Entry type=TOOL, ref=toolAssetId, version, digest。 */
  sessionManifest?: Record<string, any> | null;
  /** item 179：会话主体岗位集合（Manifest principal / session.orgPositionId）；用于 Grant 主体核对。 */
  orgPositionIds?: string[];
  /** Grant 的工具能力精确版本 `<assetId>@<version>`；缺省/空 = 无 Grant。 */
  grantedTools?: string[];
  /** Grant 的 dataScopes 投影；Tool 内容声明的 dataScopes 必须 ⊆ 该集合。 */
  grantedDataScopes?: string[];
}

export interface QmsMcpCallContext {
  actor: ToolActor | null;
  requestId: string;
  session?: QmsMcpSessionContext | null;
  /**
   * M4-B2：服务端派生的运行审计 actor 六字段（HTTP 传输层用已验签 RIT / 已验证
   * SessionManifest 绑定派生，与 `runtime_audit_event` 同源），透传到工具门 Decision
   * 的 `environment.runtimeActor`。缺省/无运行身份上下文时为 null（不伪造委托）。
   */
  runtimeActor?: RuntimeActor | null;
}

export interface QmsMcpServerOptions {
  db: Db;
  /** 冻结后的 Tool 版本绑定（由 loadToolRuntimeBinding 读取，默认来自 DB）。 */
  binding: ToolRuntimeBinding;
  adapter: QmsQualityRecordAdapter;
  /** GAPC-P0-07 B 侧：工具门 STOP DENY → Session/Lease 终止 + 提交 RUN（默认 null）。 */
  onGrantStopDecision?: GrantStopDecisionHook | null;
  serverInfo?: { name?: string; version?: string };
}

export interface QmsMcpToolResult {
  isError: boolean;
  content: Array<{ type: 'text'; text: string }>;
  structuredContent: Record<string, any>;
}

export interface QmsMcpServer {
  readonly serverInfo: { name: string; version: string };
  readonly binding: ToolRuntimeBinding;
  listTools(): QmsMcpToolListing[];
  callTool(name: string, args: Record<string, unknown> | null | undefined, context: QmsMcpCallContext): Promise<QmsMcpToolResult>;
  handle(message: unknown, context: QmsMcpCallContext): Promise<QmsMcpJsonRpcResponse | QmsMcpJsonRpcResponse[] | null>;
  close(): Promise<void>;
}

const isRecord = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * GAPC-P0-05：工具调用所依据的 Grant id（服务端会话/Manifest 派生，不接受请求体自报）。
 * 优先显式 `session.grantId`（HTTP 传输层从已加载会话投影），其次签名 Manifest 的
 * `authorization.grantId`；都没有 → null（legacy 无会话路径）。
 */
function grantIdOfContext(context: QmsMcpCallContext): string | null {
  const direct = context.session?.grantId;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const manifest = context.session?.sessionManifest;
  const fromManifest = isRecord(manifest) && isRecord(manifest.authorization) ? manifest.authorization.grantId : null;
  return typeof fromManifest === 'string' && fromManifest.trim() ? fromManifest.trim() : null;
}

const jsonRpcResult = (id: QmsMcpJsonRpcId, result: Record<string, unknown>): QmsMcpJsonRpcResponse => ({ jsonrpc: '2.0', id, result });
const jsonRpcError = (id: QmsMcpJsonRpcId, code: number, message: string, data?: unknown): QmsMcpJsonRpcResponse => ({
  jsonrpc: '2.0', id, ...(data === undefined ? { error: { code, message } } : { error: { code, message, data } }),
});

export function qmsMcpToolListing(binding: ToolRuntimeBinding): QmsMcpToolListing {
  const content = binding.content;
  return {
    name: String(content.runtimeToolName),
    title: String(content.displayName ?? content.runtimeToolName),
    description: String(content.description ?? ''),
    inputSchema: content.schema.inputSchema as Record<string, unknown>,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    _meta: {
      'eaagp/write': false,
      'eaagp/toolKind': 'read',
      permissionRef: String(content.security.permissionRef),
      namespace: String(content.namespace),
      toolAssetId: binding.assetId,
      toolAssetVersionId: binding.assetVersionId,
      contentDigest: binding.contentDigest,
      contractDigest: binding.contractDigest,
    },
  };
}

export function createQmsMcpServer(options: QmsMcpServerOptions): QmsMcpServer {
  const { db, binding, adapter } = options;
  const grantStopHook = options.onGrantStopDecision ?? null;
  const serverInfo = {
    name: options.serverInfo?.name ?? 'qms',
    version: options.serverInfo?.version ?? '1.0.0',
  };

  const errorResult = (code: string, message: string, details: Record<string, unknown> = {}): QmsMcpToolResult => {
    const structured = {
      error: { code, message, details },
      adapterMode: adapter.mode,
      fixture: adapter.mode === 'mock' ? 'qms-quality-records' : null,
      toolAssetVersionId: binding.assetVersionId,
      toolContentDigest: binding.contentDigest,
      toolContractDigest: binding.contractDigest,
      _meta: { adapterMode: adapter.mode, toolVersionId: binding.assetVersionId },
    };
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify(structured) }],
      structuredContent: structured,
    };
  };

  async function safeInvocation(
    context: QmsMcpCallContext,
    input: {
      status: 'DENIED' | 'FAILED' | 'SUCCEEDED';
      decisionId?: string | null;
      result?: unknown;
      error?: unknown;
      requestHash: string;
      durationMs?: number | null;
    },
  ): Promise<string | null> {
    const session = context.session;
    if (!session?.taskRunId || !context.actor) return null;
    try {
      const recorded = await recordToolInvocation(db, {
        tenantId: context.actor.tenantId,
        taskRunId: session.taskRunId,
        sessionId: session.sessionId,
        sessionManifestId: session.sessionManifestId,
        toolAssetId: binding.assetId,
        toolVersionId: binding.assetVersionId,
        runtimeToolName: String(binding.content.runtimeToolName),
        toolContentDigest: binding.contentDigest,
        toolContractDigest: binding.contractDigest,
        requestId: context.requestId,
        decisionId: input.decisionId ?? null,
        requestHash: input.requestHash,
        resultStatus: input.status,
        result: input.result,
        error: input.error,
        durationMs: input.durationMs ?? null,
      });
      return recorded.id;
    } catch {
      return null;
    }
  }

  async function deny(
    context: QmsMcpCallContext,
    input: {
      reasonCode: string;
      code: string;
      requestHash: string;
      action: string;
      resource: string;
      pdpDecisionId?: string | null;
      policyVersion?: string | null;
      policyDigest?: string | null;
      details?: Record<string, unknown>;
    },
  ): Promise<QmsMcpToolResult> {
    const actor = context.actor;
    if (!actor) {
      return errorResult(TOOL_ERROR_CODES.TOOL_AUTHORIZATION_UNAVAILABLE, 'no server-side actor is configured (fail-closed)', {
        reasonCode: 'AUTHENTICATION_REQUIRED',
      });
    }
    let decisionRecordId: string | null = null;
    try {
      const recorded = await recordToolDecision(db, {
        actor,
        toolName: String(binding.content.runtimeToolName),
        toolKind: 'read',
        action: input.action,
        resource: input.resource,
        effect: 'DENY',
        reasonCode: input.reasonCode,
        requestId: context.requestId,
        toolVersionId: binding.assetVersionId,
        sessionId: context.session?.sessionId ?? null,
        taskRunId: context.session?.taskRunId ?? null,
        adapterMode: adapter.mode,
        pdpDecisionId: input.pdpDecisionId ?? null,
        policyVersion: input.policyVersion ?? null,
        policyDigest: input.policyDigest ?? null,
        grantId: grantIdOfContext(context),
        requestHash: input.requestHash,
        runtimeActor: context.runtimeActor ?? null,
      });
      decisionRecordId = recorded?.id ?? null;
    } catch {
      return errorResult(TOOL_ERROR_CODES.TOOL_AUTHORIZATION_UNAVAILABLE, 'tool authorization decision could not be recorded (fail-closed)', {
        reasonCode: 'DECISION_STORE_UNAVAILABLE',
      });
    }
    const invocationId = await safeInvocation(context, {
      status: 'DENIED',
      decisionId: decisionRecordId,
      error: { code: input.code, reasonCode: input.reasonCode },
      requestHash: input.requestHash,
    });
    return errorResult(input.code, `tool ${binding.content.runtimeToolName} was not authorized (${input.reasonCode})`, {
      reasonCode: input.reasonCode,
      decisionId: input.pdpDecisionId ?? null,
      authorizationDecisionId: decisionRecordId,
      invocationId,
      ...(input.details ?? {}),
    });
  }

  function manifestEntryOf(context: QmsMcpCallContext): Record<string, any> | null {
    const entries = context.session?.sessionManifest?.entries;
    if (!Array.isArray(entries)) return null;
    return entries.find((entry: any) => entry
      && entry.type === 'TOOL'
      && entry.ref === binding.assetId
      && String(entry.version) === binding.version) ?? null;
  }

  async function callTool(
    name: string,
    rawArgs: Record<string, unknown> | null | undefined,
    context: QmsMcpCallContext,
  ): Promise<QmsMcpToolResult> {
    const runtimeToolName = String(binding.content.runtimeToolName ?? '');
    if (String(name ?? '') !== runtimeToolName) {
      return errorResult(TOOL_ERROR_CODES.TOOL_ASSET_NOT_FOUND, `tool ${String(name)} is not provided by this MCP server`, {
        runtimeToolName,
      });
    }
    if (!context.actor) {
      return errorResult(TOOL_ERROR_CODES.TOOL_AUTHORIZATION_UNAVAILABLE, 'no server-side actor is configured (fail-closed)', {
        reasonCode: 'AUTHENTICATION_REQUIRED',
      });
    }
    const actor = context.actor;
    const args = isRecord(rawArgs) ? rawArgs : {};
    const requestHash = digestContent({
      toolAssetId: binding.assetId,
      toolVersionId: binding.assetVersionId,
      requestId: context.requestId,
      sessionId: context.session?.sessionId ?? null,
      argumentsDigest: digestContent(args),
    });

    let pdp;
    try {
      pdp = toolPdpBinding(binding.content as any);
    } catch {
      return deny(context, {
        reasonCode: 'PERMISSION_REF_INVALID',
        code: TOOL_ERROR_CODES.TOOL_PERMISSION_REF_INVALID,
        requestHash,
        action: '<missing>',
        resource: '<missing>',
      });
    }

    // 1) 租户隔离：跨租户不执行，也不把拒绝写进别的租户。
    if (actor.tenantId !== binding.tenantId) {
      return deny(context, {
        reasonCode: 'TENANT_MISMATCH',
        code: TOOL_ERROR_CODES.TOOL_DENIED,
        requestHash,
        action: pdp.action,
        resource: pdp.resource,
      });
    }
    // 2) SessionManifest + TOOL Entry（会话未授权工具）。
    if (!context.session) {
      return deny(context, {
        reasonCode: 'SESSION_REQUIRED',
        code: TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
        requestHash,
        action: pdp.action,
        resource: pdp.resource,
      });
    }
    const entry = manifestEntryOf(context);
    if (!entry) {
      return deny(context, {
        reasonCode: 'MANIFEST_ENTRY_MISSING',
        code: TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
        requestHash,
        action: pdp.action,
        resource: pdp.resource,
      });
    }
    if (String(entry.digest) !== binding.contentDigest) {
      return deny(context, {
        reasonCode: 'MANIFEST_DIGEST_MISMATCH',
        code: TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
        requestHash,
        action: pdp.action,
        resource: pdp.resource,
        details: { manifestDigest: entry.digest ?? null, contentDigest: binding.contentDigest },
      });
    }
    // 3) Grant 工具能力（精确版本）+ dataScopes 收敛（Tool 声明 ⊆ Grant）。
    const capability = `${binding.assetId}@${binding.version}`;
    const granted = Array.isArray(context.session.grantedTools) ? context.session.grantedTools : [];
    if (!granted.includes(capability)) {
      return deny(context, {
        reasonCode: 'GRANT_CAPABILITY_MISSING',
        code: TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
        requestHash,
        action: pdp.action,
        resource: pdp.resource,
        details: { requiredCapability: capability },
      });
    }
    const rawDataScopes: unknown[] = Array.isArray(binding.content.security?.dataScopes)
      ? binding.content.security.dataScopes as unknown[]
      : [];
    const requiredDataScopes = rawDataScopes.filter((scope): scope is string => typeof scope === 'string');
    const grantedDataScopes: string[] = Array.isArray(context.session.grantedDataScopes) ? context.session.grantedDataScopes : [];
    const missingScopes = requiredDataScopes.filter((scope) => !grantedDataScopes.includes(scope));
    if (missingScopes.length > 0) {
      return deny(context, {
        reasonCode: 'DATA_SCOPE_MISSING',
        code: TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
        requestHash,
        action: pdp.action,
        resource: pdp.resource,
        details: { requiredDataScopes, missingDataScopes: missingScopes },
      });
    }

    // 4) PDP 工具门（读工具同样必须授权）。GAPC-P0-05：每次传入服务端派生的 Grant id，
    //    PDP 读取权威 Grant 行并把 grant_id + 当前 revocation_epoch 写入 Decision；撤权/过期 → 新 DENY。
    const grantId = grantIdOfContext(context);
    const sessionOrgPositionIds = Array.isArray(context.session?.orgPositionIds)
      ? context.session.orgPositionIds
      : (Array.isArray((context.session?.sessionManifest as any)?.principal?.orgPositionIds)
        ? ((context.session?.sessionManifest as any).principal.orgPositionIds as unknown[])
          .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
          .map((value) => value.trim())
        : []);
    const decision = await evaluateToolDecision(db, {
      actor,
      action: pdp.action,
      resource: pdp.resource,
      requestHash,
      grantId,
      // item 179：Grant 主体必须属于会话主体岗位集合；缺失/空集合按 fail-closed（仅拒本次调用，不终止会话）。
      orgPositionIds: sessionOrgPositionIds,
    });
    let authorizationDecisionId: string | null = null;
    try {
      const recorded = await recordToolDecision(db, {
        actor,
        toolName: runtimeToolName,
        toolKind: 'read',
        action: pdp.action,
        resource: pdp.resource,
        effect: decision.effect,
        reasonCode: decision.reasonCode,
        requestId: context.requestId,
        toolVersionId: binding.assetVersionId,
        sessionId: context.session.sessionId,
        taskRunId: context.session.taskRunId,
        adapterMode: adapter.mode,
        pdpDecisionId: decision.decisionId || null,
        policyVersion: decision.policyVersion || null,
        policyDigest: decision.policyDigest || null,
        policyId: decision.policyId ?? null,
        grantId: decision.grantId ?? grantId,
        revocationEpoch: decision.revocationEpoch ?? null,
        grantStatus: decision.grantStatus ?? null,
        grantRevision: decision.grantRevision ?? null,
        requestHash,
        runtimeActor: context.runtimeActor ?? null,
      });
      authorizationDecisionId = recorded?.id ?? null;
    } catch {
      return errorResult(TOOL_ERROR_CODES.TOOL_AUTHORIZATION_UNAVAILABLE, 'tool authorization decision could not be recorded (fail-closed)', {
        reasonCode: 'DECISION_STORE_UNAVAILABLE',
      });
    }
    if (decision.effect !== 'PERMIT') {
      // GAPC-P0-07 B 侧：STOP DENY 走与 `session-api` 相同的消费路径；非 STOP/旧 ALLOW/DENY_ONLY
      // 不终止，消费失败不改写工具门拒绝语义。
      const sessionDecision = await invokeGrantStopDecisionHook(grantStopHook, {
        decisionId: authorizationDecisionId ?? '',
        effect: decision.effect,
        reasonCode: decision.reasonCode,
        policyId: decision.policyId ?? null,
        grantId: decision.grantId ?? grantId,
        revocationEpoch: decision.revocationEpoch ?? null,
        tenantId: actor.tenantId,
        actor: `${actor.kind}.${actor.subjectId}`,
        origin: 'qms-tool-gate',
      });
      const invocationId = await safeInvocation(context, {
        status: 'DENIED',
        decisionId: authorizationDecisionId,
        error: { code: TOOL_ERROR_CODES.TOOL_DENIED, reasonCode: decision.reasonCode },
        requestHash,
      });
      return errorResult(TOOL_ERROR_CODES.TOOL_DENIED, `tool ${runtimeToolName} was not authorized (${decision.reasonCode})`, {
        reasonCode: decision.reasonCode,
        decisionId: decision.decisionId || null,
        authorizationDecisionId,
        invocationId,
        policyId: decision.policyId ?? null,
        policyVersion: decision.policyVersion || null,
        grantId: decision.grantId ?? grantId,
        revocationEpoch: decision.revocationEpoch ?? null,
        grantStatus: decision.grantStatus ?? null,
        ...(sessionDecision ? { sessionDecision } : {}),
      });
    }

    // 5) 执行（只读 mock Adapter；参数在触达外部系统前校验）。
    const startedAt = Date.now();
    let query;
    try {
      query = normalizeQmsQuery(args);
    } catch (error) {
      const adapterError = error instanceof QmsAdapterError
        ? error
        : new QmsAdapterError(QMS_ERROR_CODES.QUERY_INVALID, 'invalid QMS query', 422);
      const invocationId = await safeInvocation(context, {
        status: 'FAILED',
        decisionId: authorizationDecisionId,
        error: { code: adapterError.code, message: adapterError.message },
        requestHash,
        durationMs: Date.now() - startedAt,
      });
      return errorResult(adapterError.code, adapterError.message, {
        decisionId: decision.decisionId,
        authorizationDecisionId,
        invocationId,
      });
    }
    let search: QmsSearchResult;
    try {
      search = await adapter.searchRecords(query);
    } catch (error) {
      const adapterError = error instanceof QmsAdapterError
        ? error
        : new QmsAdapterError(QMS_ERROR_CODES.ADAPTER_FAILED, 'QMS adapter call failed', 503);
      const invocationId = await safeInvocation(context, {
        status: 'FAILED',
        decisionId: authorizationDecisionId,
        error: { code: adapterError.code, message: adapterError.message },
        requestHash,
        durationMs: Date.now() - startedAt,
      });
      return errorResult(adapterError.code, adapterError.message, {
        decisionId: decision.decisionId,
        authorizationDecisionId,
        invocationId,
      });
    }

    // 6) 调用台账（tool_invocations）：执行后必须留痕；写失败不返回成功结果。
    const resultDigest = digestContent(search);
    let invocationId: string | null = null;
    try {
      const recorded = await recordToolInvocation(db, {
        tenantId: actor.tenantId,
        taskRunId: context.session.taskRunId,
        sessionId: context.session.sessionId,
        sessionManifestId: context.session.sessionManifestId,
        toolAssetId: binding.assetId,
        toolVersionId: binding.assetVersionId,
        runtimeToolName,
        toolContentDigest: binding.contentDigest,
        toolContractDigest: binding.contractDigest,
        requestId: context.requestId,
        decisionId: authorizationDecisionId,
        requestHash,
        resultStatus: 'SUCCEEDED',
        result: search,
        durationMs: Date.now() - startedAt,
      });
      invocationId = recorded.id;
    } catch {
      return errorResult(TOOL_ERROR_CODES.TOOL_INVOCATION_NOT_RECORDED,
        'tool executed but the invocation could not be recorded to tool_invocations; result withheld (fail-closed)', {
          decisionId: decision.decisionId,
          authorizationDecisionId,
        });
    }

    const structured = {
      ...search,
      schemaVersion: QMS_RESULT_SCHEMA_VERSION,
      adapterMode: adapter.mode,
      fixture: adapter.mode === 'mock' ? 'qms-quality-records' : null,
      toolAssetId: binding.assetId,
      toolAssetVersionId: binding.assetVersionId,
      toolContentDigest: binding.contentDigest,
      toolContractDigest: binding.contractDigest,
      decisionId: decision.decisionId,
      authorizationDecisionId,
      invocationId,
      sessionId: context.session.sessionId,
      taskRunId: context.session.taskRunId,
      resultDigest,
      _meta: {
        adapterMode: adapter.mode,
        toolVersionId: binding.assetVersionId,
        permissionRef: pdp.action,
        pdpResource: pdp.resource,
      },
    };
    return {
      isError: false,
      content: [{ type: 'text', text: JSON.stringify(structured) }],
      structuredContent: structured,
    };
  }

  async function handleOne(message: unknown, context: QmsMcpCallContext): Promise<QmsMcpJsonRpcResponse | null> {
    if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return jsonRpcError(isRecord(message) && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : null, -32600, 'Invalid Request');
    }
    const id: QmsMcpJsonRpcId = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null;
    const method = message.method;
    const params = isRecord(message.params) ? message.params : {};
    if (method === 'initialize') {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const protocolVersion = QMS_MCP_SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : QMS_MCP_PROTOCOL_VERSION;
      return jsonRpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo,
        instructions: 'EAAGP QMS MCP server（P1-14：mock | mysql 只读）。只读 qms.search_quality_records；每次 tools/call 都经 PDP 工具门并写 authorization_decisions + tool_invocations；adapterMode=mysql 表示真实 QMS MySQL 8.0 只读后端，mock 输出不是真实 QMS 验收。',
      });
    }
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
    if (method === 'ping') return jsonRpcResult(id, {});
    if (method === 'tools/list') return jsonRpcResult(id, { tools: [qmsMcpToolListing(binding)] });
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
    serverInfo,
    binding,
    listTools: () => [qmsMcpToolListing(binding)],
    callTool,
    async handle(message, context) {
      if (Array.isArray(message)) {
        if (message.length === 0) return jsonRpcError(null, -32600, 'Invalid Request: empty batch');
        const responses: QmsMcpJsonRpcResponse[] = [];
        for (const item of message) {
          const response = await handleOne(item, context);
          if (response) responses.push(response);
        }
        return responses.length > 0 ? responses : null;
      }
      return handleOne(message, context);
    },
    async close() {
      await adapter.close?.();
    },
  };
}
