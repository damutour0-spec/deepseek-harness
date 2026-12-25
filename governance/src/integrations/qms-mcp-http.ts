/**
 * EAAGP-PHASE2-P1 / P1-16：QMS MCP HTTP 传输（生产 Fastify 注册）+ 适配器只读观测。
 *
 * 传输选择（与 P0-7 ERP MCP 同口径，不引入新 SDK）：
 *   - MCP Streamable HTTP 的 **JSON 响应** 分支：客户端 `POST`（JSON-RPC 2.0）→ `application/json`；
 *     不提供 server→client SSE（`GET`/`DELETE` 返回 405 并声明 `allow: POST`）。本 server 不主动推送
 *     通知（`tools.listChanged=false`），JSON 分支即可被发现与调用（SSE NOT RUN）。
 *
 * 与 ERP 传输的差异（QMS 的 Tool 治理链更严）：
 *   - ERP 是「adapter 内 5 工具多路复用」，QMS 只有一个 Tool（`qms.search_quality_records`），
 *     且 `createQmsMcpServer` 按**冻结版本绑定**构造（binding 参与 permissionRef/SessionManifest
 *     Entry digest 比对），因此本模块按请求解析 binding：
 *       1) `tools/call`：优先取**签名 SessionManifest 的 TOOL Entry**（`ref`+`version`）→ 精确版本；
 *          这是唯一能让 Entry.digest 与 binding.contentDigest 对上的口径，执行前不做任何降级；
 *       2) 无会话（`initialize`/`tools/list`/发现期探测）：显式 pin（`QMS_TOOL_VERSION_ID`）→
 *          否则同租户「最新可消费版本」（仅用于发现，绝不用于执行：执行必须有 Entry 校验通过）。
 *   - 会话/任务归属只接受**请求声明 + 服务端状态交叉校验**，不接受请求体自报结论：
 *       `x-eaagp-session-id` / `x-eaagp-task-id` 头（DSH mcp-client 可配静态头，值来自 DSH 子进程 env）
 *       或 JSON-RPC `params._meta['eaagp/sessionId']` / `['eaagp/taskId']`；随后由
 *       `getSessionWithManifest`（ACTIVE Manifest + Lease）与 `task_run` 反查校验租户/会话/任务一致性。
 *     授权结论（Granted tools / dataScopes）**只**来自签名 Manifest 的 `authorization.allowedCapabilities`。
 *
 * 身份与门禁（P1-7 / P1-16）：
 *   - 复用 `index.ts` 全局 `onRequest` 注入的 `req.auth`；RIT 优先（`qms.tool.invoke` scope 预检），
 *     human JWT 受 `RUNTIME_IDENTITY_LEGACY_JWT` 策略约束（默认 deny）；
 *   - 工具门仍由 `qms-mcp-server.ts` 依次执行：租户 → SessionManifest Entry(digest) → Grant 精确版本 →
 *     dataScopes → PDP（`qms.tool.invoke` / `qms-tool:<runtimeToolName>`）→ Adapter → `tool_invocations`；
 *   - 本模块额外写 `runtime_audit_event`（P1-7 契约：知识/上下文/QMS/网关 归该表），记录
 *     PERMIT/DENY/ERROR 与 `assetVersionId`/`decisionId`/`itemCount`；**不写**查询正文、SQL、密钥。
 *
 * 失败语义：
 *   - 无租户/未认证 → 401（不猜租户）；
 *   - 运行时/绑定不可用 → 503（`QMS_TOOL_VERSION_UNAVAILABLE`）；
 *   - 审计写失败 → 503 `RUNTIME_AUDIT_UNAVAILABLE` 且**不返回**工具结果（fail-closed）。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import { getSessionWithManifest } from '../delivery/session-store.js';
import {
  TOOL_ERROR_CODES,
  TOOL_PROVIDER_LIFECYCLE_STATES,
  loadToolRuntimeBinding,
  type ToolRuntimeBinding,
} from '../tools/tool-contract.js';
import type { ToolActor } from '../tools/tool-invocation.js';
import { attachRuntimeIdentityToRequest, authorizeRuntimeOperation } from '../runtime-identity/pep.js';
import { runtimeBindingOf, type RuntimeIdentityContext } from '../runtime-identity/authority.js';
import {
  legacyRuntimeActorOf,
  recordRuntimeAuditEvent,
  type RuntimeActor,
} from '../runtime-identity/audit.js';
import { RUNTIME_IDENTITY_GATEWAY_AUDIENCE } from '../runtime-identity/claims.js';
import { declareEndpointAudience } from '../runtime-identity/audience-registry.js';
import {
  createQmsMcpServer,
  type QmsMcpServer,
  type QmsMcpSessionContext,
  type QmsMcpToolResult,
} from './qms-mcp-server.js';
import {
  QMS_ERROR_CODES,
  QMS_NAMESPACE,
  QMS_PERMISSION_REF,
  QMS_TOOL_ID,
  QMS_TOOL_NAME,
  QmsAdapterError,
  createQmsAdapterFromEnv,
  type QmsQualityRecordAdapter,
} from './qms-tool-adapter.js';
import {
  createGrantStopDecisionHook,
  type GrantStopDecisionHook,
} from '../delivery/session-grant-decision.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

export const QMS_MCP_HTTP_PATH = '/api/v1/integrations/qms/mcp';
/** 只读观测端点（需认证；不返回连接串/密码/租户数据）。 */
export const QMS_ADAPTER_STATUS_HTTP_PATH = '/api/v1/integrations/qms/adapter-status';

/** 会话/任务归属声明头（DSH mcp-client 的静态头；值只放上下文引用，不放授权结论）。 */
export const QMS_SESSION_ID_HEADER = 'x-eaagp-session-id';
export const QMS_TASK_ID_HEADER = 'x-eaagp-task-id';
/** MCP `params._meta` 等价声明键（协议允许的带外上下文）。 */
export const QMS_META_SESSION_ID = 'eaagp/sessionId';
export const QMS_META_TASK_ID = 'eaagp/taskId';

/** 发现期（无会话）绑定来源：显式 pin 优先；未 pin 则同租户最新可消费版本。 */
export const QMS_TOOL_ASSET_ID_ENV = 'QMS_TOOL_ASSET_ID';
export const QMS_TOOL_VERSION_ID_ENV = 'QMS_TOOL_VERSION_ID';

/** 可被运行侧消费的 Tool 版本状态（与 `loadToolRuntimeBinding` 同口径）。 */
export const QMS_CONSUMABLE_TOOL_STATES: readonly string[] = Object.freeze([...TOOL_PROVIDER_LIFECYCLE_STATES]);

/** 传输/绑定层域内码与拒绝原因（不进入 `TARGET_ERROR_CODES`）。 */
export const QMS_MCP_TRANSPORT_ERROR_CODES = Object.freeze({
  TOOL_VERSION_UNAVAILABLE: QMS_ERROR_CODES.TOOL_VERSION_UNAVAILABLE,
  RUNTIME_AUDIT_UNAVAILABLE: 'RUNTIME_AUDIT_UNAVAILABLE',
  /** 无（或不可校验的）SessionManifest：不触达 Adapter。 */
  SESSION_REQUIRED: 'SESSION_REQUIRED',
  /** 无 TaskRun：`tool_invocations.task_run_id` 必填，无法归属即不执行。 */
  TASK_REQUIRED: 'TASK_REQUIRED',
});

/* ==================== 会话上下文 ==================== */

export interface QmsResolvedSession {
  sessionId: string;
  sessionManifestId: string;
  /** 本次调用的 TaskRun（`tool_invocations.task_run_id` 必填）。 */
  taskId: string | null;
  grantId: string | null;
  tenantId: string;
  manifest: Record<string, any>;
  /** item 179：会话主体岗位集合（Manifest principal / session.orgPositionId）；用于 Grant 主体核对。 */
  orgPositionIds: string[];
  grantedTools: string[];
  grantedDataScopes: string[];
}

const isRecord = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** 从签名 Manifest 里定位 QMS 的 TOOL Entry（`ref` 精确匹配；退化为 `metadata.namespace`）。 */
export function qmsToolEntryOfManifest(
  manifest: unknown,
  assetId: string = QMS_TOOL_ID,
): Record<string, any> | null {
  if (!isRecord(manifest) || !Array.isArray(manifest.entries)) return null;
  for (const entry of manifest.entries) {
    if (!isRecord(entry) || entry.type !== 'TOOL') continue;
    if (readString(entry.ref) === assetId) return entry;
  }
  for (const entry of manifest.entries) {
    if (!isRecord(entry) || entry.type !== 'TOOL') continue;
    if (isRecord(entry.metadata) && readString(entry.metadata.namespace) === QMS_NAMESPACE) return entry;
  }
  return null;
}

/** Manifest Entry → `asset_version.id`（`<assetId>@<version>`，版本 id 公式见 assets/routes）。 */
export function toolVersionIdOfEntry(entry: Record<string, any> | null): string | null {
  const ref = readString(entry?.ref);
  const version = readString(entry?.version);
  return ref && version ? `${ref}@${version}` : null;
}

function capabilityList(manifest: Record<string, any>, key: 'tools' | 'dataScopes'): string[] {
  const capabilities = isRecord(manifest.authorization) && isRecord(manifest.authorization.allowedCapabilities)
    ? manifest.authorization.allowedCapabilities[key]
    : null;
  return Array.isArray(capabilities)
    ? capabilities.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
}

/** 声明 → 服务端加载（ACTIVE Manifest + Lease）。返回 null 表示无法建立会话上下文（fail-closed）。 */
export async function loadQmsSessionContext(
  db: Db,
  input: { sessionId: string; taskId: string | null; tenantId: string },
): Promise<QmsResolvedSession | null> {
  const sessionId = readString(input.sessionId);
  if (!sessionId) return null;
  const loaded = await getSessionWithManifest(db as any, sessionId);
  if (!loaded) return null;
  const session = loaded.session;
  if (session.tenantId !== input.tenantId) return null;
  const manifest = isRecord(loaded.manifest) ? loaded.manifest : null;
  if (!manifest) return null;
  if (readString(manifest.tenantId) && readString(manifest.tenantId) !== input.tenantId) return null;
  const taskId = readString(input.taskId) || null;
  if (taskId) {
    // P1-21：task_run 没有 tenant_id 列（租户由 Session/运行实例归属判定），只校验存在与会话绑定。
    const task = (await db.query('SELECT id, session_id FROM task_run WHERE id=$1', [taskId])).rows[0];
    if (!task) return null;
    const boundSession = readString(task.session_id);
    // G4（QA 独立发现）：必须存在且严格相等；历史 TaskRun 的 session_id 可能为 NULL，
    // 若仅校验“非空才比较”，任意合法会话可借用未绑定 TaskRun → 审计归属可伪造。
    if (!boundSession || boundSession !== sessionId) return null;
  }
  return {
    sessionId,
    sessionManifestId: readString(loaded.manifestRow?.session_manifest_id) || readString(manifest.sessionManifestId),
    taskId,
    grantId: readString(isRecord(manifest.authorization) ? manifest.authorization.grantId : '') || null,
    tenantId: input.tenantId,
    manifest,
    orgPositionIds: Array.isArray(manifest?.principal?.orgPositionIds)
      ? manifest.principal.orgPositionIds.filter((value: unknown): value is string => typeof value === 'string' && value.trim().length > 0).map((value: string) => value.trim())
      : (typeof session.orgPositionId === 'string' && session.orgPositionId.trim() ? [session.orgPositionId.trim()] : []),
    grantedTools: capabilityList(manifest, 'tools'),
    grantedDataScopes: capabilityList(manifest, 'dataScopes'),
  };
}

/** QMS MCP server 需要的会话视图（授权结论只来自签名 Manifest）。 */
export function toQmsServerSession(session: QmsResolvedSession | null): QmsMcpSessionContext | null {
  if (!session) return null;
  return {
    sessionId: session.sessionId,
    sessionManifestId: session.sessionManifestId,
    taskRunId: session.taskId ?? '',
    // GAPC-P0-05：把签名 Manifest 的权威 grant_id 传给工具门 PDP（不接受请求体自报）。
    grantId: session.grantId,
    sessionManifest: session.manifest,
    orgPositionIds: session.orgPositionIds,
    grantedTools: session.grantedTools,
    grantedDataScopes: session.grantedDataScopes,
  };
}

/* ==================== 身份投影 ==================== */

/**
 * 服务端认证上下文 → QMS/Tool actor。只取 `req.auth`（JWT/mTLS 已认证）；
 * 无租户（AUTH_DISABLED dev 身份）→ null（调用方 401，不猜租户）。
 */
export function qmsActorFromAuth(auth: unknown): ToolActor | null {
  if (!isRecord(auth)) return null;
  const tenantCandidates = [
    readString(auth.tenantId),
    readString(auth.serviceTenantId),
    readString(auth.defaultTenantId),
    Array.isArray(auth.tenantIds) && typeof auth.tenantIds[0] === 'string' ? String(auth.tenantIds[0]).trim() : '',
  ];
  const tenantId = tenantCandidates.find((value) => value.length > 0) ?? '';
  if (!tenantId) return null;
  const roles = Array.isArray(auth.roles) ? auth.roles.filter((role: unknown): role is string => typeof role === 'string') : [];
  const nodeId = readString(auth.nodeId);
  const orgPositionIds = Array.isArray(auth.orgPositionIds)
    ? auth.orgPositionIds.filter((value: unknown): value is string => typeof value === 'string' && value.trim().length > 0).map((value: string) => value.trim())
    : undefined;
  if (nodeId) return { subjectId: nodeId, tenantId, kind: 'node', roles, ...(orgPositionIds ? { orgPositionIds } : {}) };
  const serviceId = readString(auth.serviceId);
  if (serviceId) return { subjectId: serviceId, tenantId, kind: 'service', roles, ...(orgPositionIds ? { orgPositionIds } : {}) };
  const userId = readString(auth.userId);
  if (!userId) return null;
  return { subjectId: userId, tenantId, kind: auth.kind === 'runtime' ? 'runtime' : 'human', roles, ...(orgPositionIds ? { orgPositionIds } : {}) };
}

/**
 * RIT → Tool actor（P1-7）。`runtimeBinding` 必须带上，否则 PDP 无法把策略指向运行身份
 * （RIT 不得自带 roles；见 `pdp.ts` 的 policySubjects 扩展）。
 */
export function qmsActorFromRuntimeIdentity(identity: RuntimeIdentityContext): ToolActor {
  const serviceId = identity.runtimeIdentity.startsWith('runtime:service:')
    ? identity.runtimeIdentity.slice('runtime:service:'.length)
    : identity.runtimeIdentity;
  return {
    subjectId: identity.nodeId ?? serviceId,
    tenantId: identity.tenantId,
    kind: identity.kind,
    roles: [],
    ...(identity.session?.orgPositionIds ? { orgPositionIds: [...identity.session.orgPositionIds] } : {}),
    runtimeBinding: runtimeBindingOf(identity),
    runtimeIdentity: identity.runtimeIdentity,
  };
}

/* ==================== 运行时 ==================== */

export interface QmsMcpRuntimeOptions {
  /** 治理面数据库（asset_version / market_session* / task_run / policy / 决策与台账）。 */
  db: Db;
  env?: NodeJS.ProcessEnv;
  /** 测试/嵌入方注入（默认按 `QMS_DB_MODE` 从 env 构建 mock/mysql）。 */
  adapter?: QmsQualityRecordAdapter;
  /** GAPC-P0-07 B 侧：工具门 STOP DENY → Session/Lease 终止 + 提交 RUN（默认 null）。 */
  onGrantStopDecision?: GrantStopDecisionHook | null;
}

export interface QmsMcpRuntime {
  readonly adapter: QmsQualityRecordAdapter;
  readonly assetId: string;
  /** 解析本次请求应使用的冻结版本绑定（会话 Entry 优先；发现期才退化）。 */
  resolveBinding(input: { session: QmsResolvedSession | null; tenantId: string }): Promise<ToolRuntimeBinding>;
  /** 用给定 binding 构造 MCP server（按版本缓存；不重复校验内容契约）。 */
  serverFor(binding: ToolRuntimeBinding): QmsMcpServer;
  close(): Promise<void>;
}

export function createQmsMcpRuntime(options: QmsMcpRuntimeOptions): QmsMcpRuntime {
  const db = options.db;
  const env = options.env ?? process.env;
  const assetId = readString(env[QMS_TOOL_ASSET_ID_ENV]) || QMS_TOOL_ID;
  const adapter = options.adapter ?? createQmsAdapterFromEnv(env);
  const grantStopHook = options.onGrantStopDecision ?? null;
  const bindings = new Map<string, ToolRuntimeBinding>();
  const servers = new Map<string, QmsMcpServer>();

  async function loadBinding(versionId: string): Promise<ToolRuntimeBinding> {
    const cached = bindings.get(versionId);
    if (cached) return cached;
    const binding = await loadToolRuntimeBinding(db as any, versionId);
    bindings.set(versionId, binding);
    return binding;
  }

  /** 同租户最新可消费版本（仅发现期；执行路径必须有 SessionManifest Entry）。 */
  async function latestConsumableVersionId(tenantId: string): Promise<string | null> {
    const { rows } = await db.query(
      `SELECT av.id FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
        WHERE av.asset_id=$1 AND ad.tenant_id=$2 AND av.lifecycle_state = ANY($3::text[])
        ORDER BY av.created_at DESC, av.version DESC LIMIT 1`,
      [assetId, tenantId, [...QMS_CONSUMABLE_TOOL_STATES]],
    );
    const id = readString(rows[0]?.id);
    return id || null;
  }

  return {
    adapter,
    get assetId() {
      return assetId;
    },
    async resolveBinding(input) {
      const entry = qmsToolEntryOfManifest(input.session?.manifest ?? null, assetId);
      if (entry) {
        const versionId = toolVersionIdOfEntry(entry);
        if (versionId) return loadBinding(versionId);
      }
      const pinned = readString(env[QMS_TOOL_VERSION_ID_ENV]);
      if (pinned) return loadBinding(pinned);
      const latest = await latestConsumableVersionId(input.tenantId);
      if (latest) return loadBinding(latest);
      throw new QmsAdapterError(
        QMS_ERROR_CODES.TOOL_VERSION_UNAVAILABLE,
        'no consumable QMS tool version is available (freeze/publish the tool version or pin QMS_TOOL_VERSION_ID)',
        503,
      );
    },
    serverFor(binding) {
      const key = `${binding.assetId}@${binding.version}`;
      const cached = servers.get(key);
      if (cached) return cached;
      const server = createQmsMcpServer({
        db: db as any,
        binding,
        adapter,
        ...(grantStopHook ? { onGrantStopDecision: grantStopHook } : {}),
      });
      servers.set(key, server);
      return server;
    },
    async close() {
      bindings.clear();
      servers.clear();
      await adapter.close?.();
    },
  };
}

/* ==================== JSON-RPC / 请求体工具 ==================== */

function containsToolCall(body: unknown): boolean {
  if (Array.isArray(body)) return body.some((item) => containsToolCall(item));
  return isRecord(body) && body.method === 'tools/call';
}

function firstToolCallParams(body: unknown): Record<string, any> | null {
  if (Array.isArray(body)) {
    for (const item of body) {
      const params = firstToolCallParams(item);
      if (params) return params;
    }
    return null;
  }
  if (!isRecord(body) || body.method !== 'tools/call') return null;
  return isRecord(body.params) ? body.params : {};
}

function requestMessageId(body: unknown): string | number | null {
  const first = Array.isArray(body) ? body[0] : body;
  const id = isRecord(first) ? first.id : null;
  return typeof id === 'string' || typeof id === 'number' ? id : null;
}

function metaString(params: Record<string, any> | null, key: string): string {
  const meta = isRecord(params?._meta) ? params!._meta : null;
  return readString(meta?.[key]);
}

/** 声明优先级：HTTP 头优先（DSH mcp-client 静态头由子进程 env 派生），其次 `params._meta`。 */
export function requestContextClaims(
  body: unknown,
  headers: Record<string, unknown>,
): { sessionId: string; taskId: string } {
  const params = firstToolCallParams(body);
  const headerSession = readString(Array.isArray(headers[QMS_SESSION_ID_HEADER]) ? headers[QMS_SESSION_ID_HEADER][0] : headers[QMS_SESSION_ID_HEADER]);
  const headerTask = readString(Array.isArray(headers[QMS_TASK_ID_HEADER]) ? headers[QMS_TASK_ID_HEADER][0] : headers[QMS_TASK_ID_HEADER]);
  return {
    sessionId: headerSession || metaString(params, QMS_META_SESSION_ID),
    taskId: headerTask || metaString(params, QMS_META_TASK_ID),
  };
}

function toolResultsOf(response: unknown): QmsMcpToolResult[] {
  const list = Array.isArray(response) ? response : response ? [response] : [];
  const results: QmsMcpToolResult[] = [];
  for (const item of list) {
    const result = isRecord(item) ? item.result : null;
    if (isRecord(result) && typeof result.isError === 'boolean') results.push(result as unknown as QmsMcpToolResult);
  }
  return results;
}

function outcomeOf(result: QmsMcpToolResult): 'PERMIT' | 'DENY' | 'ERROR' {
  if (!result.isError) return 'PERMIT';
  const code = readString(result.structuredContent?.error?.code);
  if (code === TOOL_ERROR_CODES.TOOL_DENIED
    || code === TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE
    || code === TOOL_ERROR_CODES.TOOL_ASSET_NOT_FOUND
    || code === TOOL_ERROR_CODES.TOOL_PERMISSION_REF_INVALID
    || code === TOOL_ERROR_CODES.TOOL_AUTHORIZATION_UNAVAILABLE) return 'DENY';
  return 'ERROR';
}

function errorReasonOf(result: QmsMcpToolResult): string {
  const error = result.structuredContent?.error;
  return readString(error?.details?.reasonCode) || readString(error?.code) || 'UNKNOWN';
}

function itemCountOf(result: QmsMcpToolResult): number | null {
  const items = result.structuredContent?.items;
  return Array.isArray(items) ? items.length : null;
}

/** 工具级错误结果（传输层前置条件不满足时；结构与会话内 DENY 对齐，便于客户端统一处理）。 */
function toolErrorResponse(
  id: string | number | null,
  code: string,
  message: string,
  details: Record<string, unknown> = {},
): Record<string, unknown> {
  const structured = {
    error: { code, message, details },
    adapterMode: null,
    fixture: null,
    toolAssetVersionId: null,
    toolContentDigest: null,
    toolContractDigest: null,
    _meta: { adapterMode: null, toolVersionId: null },
  };
  return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured } };
}

const unauthorizedBody = (): Record<string, unknown> => ({
  jsonrpc: '2.0',
  id: null,
  error: {
    code: -32001,
    message: 'an authenticated QMS actor with a tenant is required (server-side identity only)',
    data: { code: TOOL_ERROR_CODES.TOOL_AUTHORIZATION_UNAVAILABLE },
  },
});

function serviceUnavailable(id: string | number | null, code: string, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id, error: { code: -32002, message, data: { code } } };
}

/* ==================== 路由 ==================== */

export interface QmsMcpHttpOptions {
  path?: string;
  env?: NodeJS.ProcessEnv;
  /** 测试注入：替代 env 构建的 runtime（必须仍实现同一授权/落库语义才可当证据）。 */
  createRuntime?: () => QmsMcpRuntime | Promise<QmsMcpRuntime>;
}

export function registerQmsMcpRoutes(app: FastifyInstance, pool: Db, options: QmsMcpHttpOptions = {}): void {
  const path = options.path ?? QMS_MCP_HTTP_PATH;
  // G1-B：声明本端点的 RIT 受众（启动期与注册表比对；自定义 path 由调用方自行负责登记）。
  declareEndpointAudience(app, {
    id: 'qms.mcp',
    method: 'POST',
    path,
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'integrations/qms-mcp-http.ts',
    registrar: 'registerQmsMcpRoutes',
  });
  const env = options.env ?? process.env;
  // GAPC-P0-07 B 侧：生产 HTTP 装配默认注入 STOP DENY 消费 hook（仅当 DB 具备事务连接能力；
  // 假 DB/嵌入测试与显式 `createRuntime` 注入不受影响）。
  const grantStopHook = typeof (pool as unknown as { connect?: unknown })?.connect === 'function'
    ? createGrantStopDecisionHook(pool as unknown as Pool, { origin: 'qms-tool-gate' })
    : null;
  let runtime: QmsMcpRuntime | null = null;
  let runtimeError: QmsAdapterError | null = null;
  let pending: Promise<QmsMcpRuntime> | null = null;

  async function getRuntime(): Promise<QmsMcpRuntime> {
    if (runtime) return runtime;
    if (runtimeError) throw runtimeError;
    if (!pending) {
      pending = Promise.resolve()
        .then(() => (options.createRuntime
          ? options.createRuntime()
          : createQmsMcpRuntime({
              db: pool,
              env,
              ...(grantStopHook ? { onGrantStopDecision: grantStopHook } : {}),
            })))
        .then((created) => {
          runtime = created;
          app.log.info(
            {
              event: 'qms.mcp.runtime',
              adapterMode: created.adapter.mode,
              toolAssetId: created.assetId,
            },
            'QMS MCP runtime initialized',
          );
          return created;
        })
        .catch((error: unknown) => {
          runtimeError = error instanceof QmsAdapterError
            ? error
            : new QmsAdapterError(QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 'QMS MCP runtime could not be initialized', 503);
          throw runtimeError;
        })
        .finally(() => {
          pending = null;
        });
    }
    return pending;
  }

  app.post(path, async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = typeof (req as { id?: unknown }).id === 'string' && (req as { id: string }).id
      ? (req as { id: string }).id
      : randomUUID();
    const body = req.body;
    const toolCall = containsToolCall(body);
    const claims = requestContextClaims(body, req.headers as Record<string, unknown>);

    // P1-7：工具调用必须带运行身份（RIT）或受策略约束的 human 身份；声明了会话就校验 Manifest。
    const authorization = await authorizeRuntimeOperation(req as any, {
      db: pool as any,
      audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
      action: QMS_PERMISSION_REF,
      resource: 'qms-mcp:tools/call',
      requiredScope: toolCall ? 'qms.tool.invoke' : null,
      requireIdentity: toolCall,
      sessionId: claims.sessionId || null,
      taskId: claims.taskId || null,
      requestId,
      auditDenials: toolCall,
    });
    attachRuntimeIdentityToRequest(req as any, authorization);
    if (!authorization.allowed) {
      const failure = authorization.error!;
      return reply.code(failure.status).send({
        jsonrpc: '2.0',
        id: requestMessageId(body),
        error: {
          code: -32001,
          message: failure.message,
          data: { code: failure.code, ...(failure.details ? { details: failure.details } : {}), requestId },
        },
      });
    }

    // RIT 路径用服务端派生的 actor；否则沿用既有 `req.auth` 投影（legacy/P0）。
    const actor = authorization.identity
      ? qmsActorFromRuntimeIdentity(authorization.identity)
      : qmsActorFromAuth((req as { auth?: unknown }).auth);
    if (!actor) return reply.code(401).send(unauthorizedBody());

    let active: QmsMcpRuntime;
    try {
      active = await getRuntime();
    } catch (error) {
      const qmsError = error instanceof QmsAdapterError
        ? error
        : new QmsAdapterError(QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 'QMS MCP server is not available', 503);
      return reply.code(503).send(serviceUnavailable(requestMessageId(body), qmsError.code, 'QMS MCP server is not available'));
    }

    if (!toolCall) {
      // 控制面（initialize / tools/list / ping）：不需要会话；绑定取发现口径。
      try {
        const binding = await active.resolveBinding({ session: null, tenantId: actor.tenantId });
        const response = await active.serverFor(binding).handle(body, { actor, requestId, session: null });
        if (response === null) return reply.code(202).send();
        reply.header('cache-control', 'no-store');
        return reply.code(200).send(response);
      } catch (error) {
        const qmsError = error instanceof QmsAdapterError
          ? error
          : new QmsAdapterError(QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 'QMS tool version is unavailable', 503);
        return reply.code(503).send(serviceUnavailable(requestMessageId(body), qmsError.code, qmsError.message));
      }
    }

    // 工具调用：会话声明 → 服务端状态校验 → 精确版本绑定 → 工具门（server 内）→ 审计。
    let session: QmsResolvedSession | null = null;
    try {
      session = await loadQmsSessionContext(pool, {
        sessionId: claims.sessionId,
        taskId: claims.taskId,
        tenantId: actor.tenantId,
      });
    } catch (error) {
      // 只记录错误码（不写请求体/会话内容）；随后按「无会话」fail-closed。
      app.log.warn({
        event: 'qms.mcp.session.load_failed',
        requestId,
        code: (error as { code?: unknown })?.code ?? 'ERROR',
      }, 'QMS session context could not be loaded; the tool call will be denied');
      session = null;
    }
    // M4-B2：服务端派生的六字段 actor 同时用于 `runtime_audit_event` 与工具门 Decision 的
    // `environment.runtimeActor`（同链一致）；RIT 路径来自已验签身份/会话绑定，legacy 路径沿用
    // 既有 `legacyRuntimeActorOf` 占位（delegatedBy 只取已验证 Manifest principal，缺失为 null，不伪造）。
    const auditActor: RuntimeActor = {
      ...(authorization.runtimeActor
        ?? legacyRuntimeActorOf((req as { auth?: unknown }).auth, { tenantId: actor.tenantId, label: 'qms-mcp-human' })),
      tenantId: actor.tenantId,
      sessionId: session?.sessionId ?? null,
      taskId: session?.taskId ?? null,
      grantId: session?.grantId ?? null,
      delegatedBy: authorization.runtimeActor?.delegatedBy
        ?? (session ? readString(session.manifest?.principal?.userId) || null : null),
    };

    /** 记录一条运行侧审计；失败即 fail-closed（不返回工具结果）。 */
    async function audit(input: {
      outcome: 'PERMIT' | 'DENY' | 'ERROR';
      reasonCode: string;
      binding: ToolRuntimeBinding | null;
      result: QmsMcpToolResult | null;
      adapterMode: string | null;
    }): Promise<boolean> {
      try {
        await recordRuntimeAuditEvent(pool as any, {
          runtimeActor: auditActor,
          action: QMS_PERMISSION_REF,
          resource: `qms-tool:${QMS_TOOL_NAME}`,
          outcome: input.outcome,
          reasonCode: input.reasonCode,
          decisionId: readString(input.result?.structuredContent?.authorizationDecisionId) || null,
          assetVersionId: input.binding?.assetVersionId ?? null,
          itemCount: input.result ? itemCountOf(input.result) : null,
          requestId,
          sessionScoped: Boolean(session?.grantId),
          taskScoped: Boolean(session?.grantId && session?.taskId),
          details: {
            adapterMode: input.adapterMode,
            toolName: QMS_TOOL_NAME,
            toolContentDigest: input.binding?.contentDigest ?? null,
            invocationId: readString(input.result?.structuredContent?.invocationId) || null,
            reasonCode: input.reasonCode,
            // P1-21 诊断：声明值原样（仅引用 id，不含凭据）；用于区分「头为空」与「绑定不符」。
            claimedSessionId: claims.sessionId || null,
            claimedTaskId: claims.taskId || null,
          },
        });
        return true;
      } catch {
        return false;
      }
    }

    // 前置条件不足：会话/任务无法归属 → 不触达 Adapter，写 DENY 审计后返回工具级错误。
    if (!session) {
      const reasonCode = QMS_MCP_TRANSPORT_ERROR_CODES.SESSION_REQUIRED;
      const audited = await audit({ outcome: 'DENY', reasonCode, binding: null, result: null, adapterMode: active.adapter.mode });
      if (!audited) {
        return reply.code(503).send(serviceUnavailable(requestMessageId(body), QMS_MCP_TRANSPORT_ERROR_CODES.RUNTIME_AUDIT_UNAVAILABLE,
          'runtime audit could not be recorded; the tool call was not executed'));
      }
      reply.header('cache-control', 'no-store');
      return reply.code(200).send(toolErrorResponse(
        requestMessageId(body),
        TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
        'QMS tool calls require a server-verified SessionManifest and a TaskRun (x-eaagp-session-id / x-eaagp-task-id)',
        { reasonCode },
      ));
    }
    if (!session.taskId) {
      const reasonCode = QMS_MCP_TRANSPORT_ERROR_CODES.TASK_REQUIRED;
      const audited = await audit({ outcome: 'DENY', reasonCode, binding: null, result: null, adapterMode: active.adapter.mode });
      if (!audited) {
        return reply.code(503).send(serviceUnavailable(requestMessageId(body), QMS_MCP_TRANSPORT_ERROR_CODES.RUNTIME_AUDIT_UNAVAILABLE,
          'runtime audit could not be recorded; the tool call was not executed'));
      }
      reply.header('cache-control', 'no-store');
      return reply.code(200).send(toolErrorResponse(
        requestMessageId(body),
        TOOL_ERROR_CODES.TOOL_INVOCATION_NOT_RECORDED,
        'QMS tool calls require a TaskRun id (x-eaagp-task-id) so tool_invocations can be attributed',
        { reasonCode },
      ));
    }

    let binding: ToolRuntimeBinding;
    try {
      binding = await active.resolveBinding({ session, tenantId: actor.tenantId });
    } catch (error) {
      const qmsError = error instanceof QmsAdapterError ? error : null;
      const audited = await audit({
        outcome: 'ERROR',
        reasonCode: qmsError?.code ?? 'TOOL_VERSION_UNAVAILABLE',
        binding: null,
        result: null,
        adapterMode: active.adapter.mode,
      });
      if (!audited) {
        return reply.code(503).send(serviceUnavailable(requestMessageId(body), QMS_MCP_TRANSPORT_ERROR_CODES.RUNTIME_AUDIT_UNAVAILABLE,
          'runtime audit could not be recorded; the tool call was not executed'));
      }
      return reply.code(503).send(serviceUnavailable(
        requestMessageId(body),
        qmsError?.code ?? QMS_ERROR_CODES.TOOL_VERSION_UNAVAILABLE,
        'QMS tool version binding is unavailable',
      ));
    }

    try {
      const response = await active.serverFor(binding).handle(body, {
        actor,
        requestId,
        session: toQmsServerSession(session),
        runtimeActor: auditActor,
      });
      if (response === null) return reply.code(202).send();
      const results = toolResultsOf(response);
      const outcomes = results.map(outcomeOf);
      const outcome: 'PERMIT' | 'DENY' | 'ERROR' = outcomes.includes('DENY')
        ? 'DENY'
        : outcomes.includes('ERROR') ? 'ERROR' : 'PERMIT';
      const failure = results.find((result) => result.isError) ?? null;
      const audited = await audit({
        outcome,
        reasonCode: failure ? errorReasonOf(failure) : 'PERMIT',
        binding,
        result: failure ?? results[0] ?? null,
        adapterMode: active.adapter.mode,
      });
      if (!audited) {
        return reply.code(503).send(serviceUnavailable(
          requestMessageId(body),
          QMS_MCP_TRANSPORT_ERROR_CODES.RUNTIME_AUDIT_UNAVAILABLE,
          'runtime audit could not be recorded; the tool result is withheld (fail-closed)',
        ));
      }
      reply.header('cache-control', 'no-store');
      return reply.code(200).send(response);
    } catch (error) {
      const qmsError = error instanceof QmsAdapterError ? error : null;
      await audit({
        outcome: 'ERROR',
        reasonCode: qmsError?.code ?? 'MCP_HANDLER_FAILED',
        binding,
        result: null,
        adapterMode: active.adapter.mode,
      }).catch(() => false);
      if (qmsError) {
        return reply.code(500).send({
          jsonrpc: '2.0',
          id: requestMessageId(body),
          error: { code: -32002, message: qmsError.message, data: { code: qmsError.code } },
        });
      }
      return reply.code(500).send({
        jsonrpc: '2.0',
        id: requestMessageId(body),
        error: { code: -32603, message: 'QMS MCP handler failed' },
      });
    }
  });

  /**
   * 适配器只读观测（认证层由全局 `onRequest` + 本 handler 的 actor 校验共同保证）。
   * 只暴露模式/池状态/非敏感配置；**不**返回 host/账号/密码/连接串/SecretRef 内容。
   */
  app.get(QMS_ADAPTER_STATUS_HTTP_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
    const actor = qmsActorFromAuth((req as { auth?: unknown }).auth);
    if (!actor) return reply.code(401).send({ error: 'unauthorized' });
    let report: Record<string, unknown>;
    try {
      const active = await getRuntime();
      const adapter = active.adapter as QmsQualityRecordAdapter & {
        state?: () => string;
        configView?: () => Record<string, unknown>;
      };
      const configView = typeof adapter.configView === 'function' ? adapter.configView() : null;
      report = {
        adapterMode: adapter.mode,
        toolName: QMS_TOOL_NAME,
        permissionRef: QMS_PERMISSION_REF,
        toolAssetId: active.assetId,
        runtime: 'initialized',
        // mock 明确标注 fixture；mysql 的真实连通性只能由一次查询证明（本端点不主动连库）。
        fixture: adapter.mode === 'mock' ? 'qms-quality-records' : null,
        poolState: typeof adapter.state === 'function' ? adapter.state() : null,
        configView,
        configError: null,
      };
    } catch (error) {
      report = {
        adapterMode: null,
        toolName: QMS_TOOL_NAME,
        permissionRef: QMS_PERMISSION_REF,
        runtime: 'failed',
        fixture: null,
        poolState: null,
        configView: null,
        configError: error instanceof QmsAdapterError ? error.code : QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED,
      };
    }
    reply.header('cache-control', 'no-store');
    return reply.send(report);
  });

  // Streamable HTTP 的 SSE 分支不提供：显式 405，避免客户端误以为有长连接。
  for (const method of ['GET', 'DELETE'] as const) {
    app.route({
      method,
      url: path,
      handler: async (_req: FastifyRequest, reply: FastifyReply) => reply
        .code(405)
        .header('allow', 'POST')
        .send({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32000, message: 'this QMS MCP endpoint accepts POST JSON-RPC only (no SSE stream)' },
        }),
    });
  }

  app.addHook('onClose', async () => {
    const active = runtime;
    runtime = null;
    runtimeError = null;
    pending = null;
    if (active) await active.close();
  });
}

/** 供测试/运维断言：QMS Tool 的固定 PDP 绑定（`qms.tool.invoke` / `qms-tool:<name>`）。 */
export const QMS_MCP_PDP_BINDING = Object.freeze({
  action: QMS_PERMISSION_REF,
  resource: `qms-tool:${QMS_TOOL_NAME}`,
  namespace: QMS_NAMESPACE,
  runtimeToolName: QMS_TOOL_NAME,
});

/** 供运维核对请求体摘要（不含参数正文）。 */
export function qmsToolCallRequestDigest(body: unknown): string | null {
  const params = firstToolCallParams(body);
  if (!params) return null;
  return digestContent({ name: readString(params.name), argumentsDigest: digestContent(params.arguments ?? {}) });
}
