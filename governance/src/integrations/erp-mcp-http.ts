/**
 * EAAGP-PHASE2-P0 / task-68：ERP MCP HTTP 传输（生产 Fastify 注册）。
 *
 * 传输选择（按现有依赖/协议，不引入新 SDK）：
 *   - MCP Streamable HTTP 的 **JSON 响应** 分支：客户端 `POST`（JSON-RPC 2.0）→ `application/json`
 *     响应；不提供 server→client SSE（`GET` 返回 405 并声明 `allow: POST`）。
 *     理由：仓库既有依赖是 Fastify + pg，没有 `@modelcontextprotocol/sdk`；本 server 不主动推送
 *     通知（`tools.listChanged=false`），JSON 分支即可被 MCP 客户端发现与调用，避免为 SSE 引入
 *     长连接/心跳/背压的运维面（SSE NOT RUN，见契约 §11）。
 *   - DSH 本地场景另提供 stdio 传输（`erp-mcp-stdio.ts`），同一协议处理器复用。
 *
 * 注册与启动安全：
 *   - 路由在 `buildGovernanceApp()` 中**始终注册**，但 runtime **懒构造**：生产默认 mock 且未显式
 *     `ERP_ALLOW_MOCK_IN_PRODUCTION` 时，不能让装配期抛错拖垮整个治理面（task-67 边界）；
 *     首次调用才构造，配置不合法 → JSON-RPC error（fail-closed），不静默降级。
 *
 * 身份（会话/工具授权）：
 *   - 复用 `index.ts` 全局 `onRequest`（JWT / mTLS node / service）注入的 `req.auth`；
 *   - 传输层把它投影成 `ErpActor`（tenant 必填）；无租户/未认证 → 401，不接受请求体自报 actor；
 *   - 每个工具调用再做 PDP 工具门 + 决策落库（见 erp-mcp-server.ts / erp-decisions.ts）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §4.7。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { createErpAdapter, type ErpAdapter } from './erp-adapter.js';
import { createDbErpAuditSink, createMemoryErpAuditSink, type ErpAuditDb } from './erp-audit.js';
import { resolveErpAdapterMode, type ErpAdapterModeStatus } from './erp-config.js';
import {
  createDbErpDecisionRecorder,
  createDenyAllErpToolAuthorizer,
  createPdpErpToolAuthorizer,
  createRecordingErpWriteAuthorizer,
  type ErpDecisionDb,
  type ErpDecisionRecorder,
  type ErpToolAuthorizer,
} from './erp-decisions.js';
import { ERP_MCP_HTTP_PATH, createErpMcpServer, toJsonRpcError, type ErpMcpServer } from './erp-mcp-server.js';
import { ERP_ERROR_CODES, ErpError, toErpError } from './erp-errors.js';
import { createDenyAllErpWriteAuthorizer, createPdpErpWriteAuthorizer } from './erp-write.js';
import type { ErpActor, ErpAuditSink, ErpDataSource, ErpWriteAuthorizer } from './erp-types.js';
import {
  authorizeRuntimeOperation,
  attachRuntimeIdentityToRequest,
} from '../runtime-identity/pep.js';
import { runtimeBindingOf, type RuntimeIdentityContext } from '../runtime-identity/authority.js';
import type { RuntimeActor } from '../runtime-identity/audit.js';
import { RUNTIME_IDENTITY_GATEWAY_AUDIENCE } from '../runtime-identity/claims.js';
import { declareEndpointAudience } from '../runtime-identity/audience-registry.js';
import {
  createGrantStopDecisionHook,
  type GrantStopDecisionHook,
} from '../delivery/session-grant-decision.js';

export { ERP_MCP_HTTP_PATH };

/**
 * P0-7 QA F-01：ERP 适配器模式只读观测端点（需认证；不返回 URL/凭证/租户）。
 * 生产启动日志同时输出 `erpAdapterMode`/`mockAllowed`（见 `registerErpMcpRoutes`）。
 */
export const ERP_ADAPTER_STATUS_HTTP_PATH = '/api/v1/integrations/erp/adapter-status';

/** 进程内 runtime（一个治理面进程一个 ERP MCP server；mock 数据源随之共享）。 */
export interface ErpMcpRuntime {
  server: ErpMcpServer;
  adapter: ErpAdapter;
  close(): Promise<void>;
}

export interface ErpMcpRuntimeOptions {
  /** 治理面数据库（`policy` + `authorization_decisions`）；null = 无决策存储（工具调用 fail-closed）。 */
  db: ErpDecisionDb | null;
  env?: NodeJS.ProcessEnv;
  nodeEnv?: string;
  /** 测试/嵌入方可注入（默认从 env 构建 mock/real Adapter）。 */
  adapter?: ErpAdapter;
  authorizer?: ErpToolAuthorizer;
  decisions?: ErpDecisionRecorder;
  /** 写门授权器（默认 PDP + 记录写门 Decision）。 */
  writeAuthorizer?: ErpWriteAuthorizer;
  dataSource?: ErpDataSource;
  /**
   * 审计 sink（task-69）：缺省时，Pool 形态的 `db`（有 `connect`）→ `erp_audit_event` 持久化；
   * 否则退化为内存链（mock/嵌入/测试）。测试与嵌入方可显式注入。
   */
  auditSink?: ErpAuditSink;
  /** GAPC-P0-07 B 侧：工具门 STOP DENY → Session/Lease 终止 + 提交 RUN（默认 null）。 */
  onGrantStopDecision?: GrantStopDecisionHook | null;
}

/**
 * 创建 ERP MCP runtime：
 *   工具门（读+写）：PDP ToolAuthorizer + `authorization_decisions` 记录；
 *   写门：`createPdpErpWriteAuthorizer`（task-67 既有语义）+ 记录写门 Decision。
 */
export function createErpMcpRuntime(options: ErpMcpRuntimeOptions): ErpMcpRuntime {
  const db = options.db ?? null;
  const authorizer = options.authorizer
    ?? (db ? createPdpErpToolAuthorizer({ db }) : createDenyAllErpToolAuthorizer('NO_DECISION_STORE'));
  const decisions = options.decisions ?? (db ? createDbErpDecisionRecorder(db) : null);
  const writeAuthorizer = options.writeAuthorizer
    ?? (db
      ? createRecordingErpWriteAuthorizer(createPdpErpWriteAuthorizer({ db }), { db })
      : createDenyAllErpWriteAuthorizer('NO_DECISION_STORE'));
  // task-69：Pool 形态的 db（`connect()` 返回可查询 client）→ 默认把 ERP 审计写入
  // `erp_audit_event`（哈希链 + 幂等）；假 DB/单连接保留内存链（fail-closed 语义不变）。
  const auditSink = options.auditSink
    ?? (db && typeof (db as { connect?: unknown }).connect === 'function'
      ? createDbErpAuditSink(db as ErpAuditDb)
      : createMemoryErpAuditSink());
  const adapter = options.adapter ?? createErpAdapter({
    env: options.env,
    nodeEnv: options.nodeEnv,
    authorizer: writeAuthorizer,
    dataSource: options.dataSource,
    auditSink,
  });
  const server = createErpMcpServer({
    adapter,
    authorizer,
    decisions,
    ...(options.onGrantStopDecision ? { onGrantStopDecision: options.onGrantStopDecision } : {}),
  });
  return {
    server,
    adapter,
    async close() {
      await server.close();
    },
  };
}

/**
 * 服务端认证上下文 → ERP actor。只取 `req.auth`（JWT/mTLS 已认证）；
 * 无租户（例如 AUTH_DISABLED dev 身份）→ null（调用方 401，不猜租户）。
 */
export function erpActorFromAuth(auth: unknown): ErpActor | null {
  if (!auth || typeof auth !== 'object') return null;
  const context = auth as Record<string, unknown>;
  const readString = (key: string): string => (typeof context[key] === 'string' ? String(context[key]).trim() : '');
  const roles = Array.isArray(context.roles)
    ? context.roles.filter((role): role is string => typeof role === 'string')
    : [];
  const tenantCandidates = [
    readString('tenantId'),
    readString('serviceTenantId'),
    readString('defaultTenantId'),
    Array.isArray(context.tenantIds) && typeof context.tenantIds[0] === 'string' ? context.tenantIds[0] : '',
  ];
  const tenantId = tenantCandidates.find((value) => value.length > 0) ?? '';
  if (!tenantId) return null;
  const orgPositionIds = Array.isArray(context.orgPositionIds)
    ? (context.orgPositionIds as unknown[])
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .map((value) => value.trim())
    : undefined;
  const nodeId = readString('nodeId');
  if (nodeId) return { subjectId: nodeId, tenantId, kind: 'node', roles, ...(orgPositionIds ? { orgPositionIds } : {}) };
  const serviceId = readString('serviceId');
  if (serviceId) return { subjectId: serviceId, tenantId, kind: 'service', roles, ...(orgPositionIds ? { orgPositionIds } : {}) };
  const userId = readString('userId');
  if (!userId) return null;
  return { subjectId: userId, tenantId, kind: context.kind === 'runtime' ? 'runtime' : 'human', roles, ...(orgPositionIds ? { orgPositionIds } : {}) };
}

/**
 * RIT → ERP actor（P1-7）。节点身份的 subject 是 nodeId；服务身份取 `runtime:service:<id>` 的 id。
 * roles 为空：身份不得自带授权结论，工具门仍由 PDP 按 DB policy 求值。
 */
export function erpActorFromRuntimeIdentity(identity: RuntimeIdentityContext): ErpActor {
  const serviceId = identity.runtimeIdentity.startsWith('runtime:service:')
    ? identity.runtimeIdentity.slice('runtime:service:'.length)
    : identity.runtimeIdentity;
  return {
    subjectId: identity.nodeId ?? serviceId,
    kind: identity.kind,
    tenantId: identity.tenantId,
    roles: [],
    orgPositionIds: identity.session?.orgPositionIds ? [...identity.session.orgPositionIds] : [],
    // 契约 §4：P1-7 起运行侧 PDP Principal 的 runtimeBinding 必须非空。
    runtimeBinding: runtimeBindingOf(identity),
    runtimeIdentity: identity.runtimeIdentity,
  };
}

/** 判断一条 JSON-RPC 消息/批次是否包含 `tools/call`（只有工具调用需要运行身份）。 */
function containsToolCall(body: unknown): boolean {
  if (Array.isArray(body)) return body.some((item) => containsToolCall(item));
  return !!body && typeof body === 'object' && (body as { method?: unknown }).method === 'tools/call';
}

function toolCallArgsOf(body: unknown): Record<string, unknown> {
  if (Array.isArray(body)) {
    for (const item of body) {
      const args = toolCallArgsOf(item);
      if (Object.keys(args).length > 0) return args;
    }
    return {};
  }
  if (!body || typeof body !== 'object') return {};
  const params = (body as { params?: unknown }).params;
  if (!params || typeof params !== 'object') return {};
  const args = (params as { arguments?: unknown }).arguments;
  return args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

function readOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export interface ErpMcpHttpOptions {
  path?: string;
  /** 环境变量源（默认 `process.env`；注入便于测试与嵌入方）。 */
  env?: NodeJS.ProcessEnv;
  /** 生产 mock 守卫用（默认从 `env.NODE_ENV` 读取）。 */
  nodeEnv?: string;
  /** 测试注入：替代 env 构建的 runtime（必须仍实现同一授权/落库语义才可当证据）。 */
  createRuntime?: () => ErpMcpRuntime | Promise<ErpMcpRuntime>;
}

const unauthorizedBody = (): Record<string, unknown> => ({
  jsonrpc: '2.0',
  id: null,
  error: {
    code: -32001,
    message: 'an authenticated ERP actor with a tenant is required (server-side identity only)',
    data: { code: ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE },
  },
});

/**
 * 注册 ERP MCP HTTP 路由（生产 `buildGovernanceApp()` 调用）。
 * 路由不在 `ROUTE_SECURITY_REGISTRY` 中：授权由本模块按工具调用求值（不经过 route-PEP 白名单），
 * 避免为新增 action 修改 P0-1..P0-6 冻结的 action-registry/route-security 契约。
 */
export function registerErpMcpRoutes(app: FastifyInstance, pool: ErpDecisionDb, options: ErpMcpHttpOptions = {}): void {
  const path = options.path ?? ERP_MCP_HTTP_PATH;
  // G1-B：声明本端点的 RIT 受众（启动期与注册表比对；自定义 path 由调用方自行负责登记）。
  declareEndpointAudience(app, {
    id: 'erp.mcp',
    method: 'POST',
    path,
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'integrations/erp-mcp-http.ts',
    registrar: 'registerErpMcpRoutes',
  });
  const env = options.env ?? process.env;
  // GAPC-P0-07 B 侧：生产 HTTP 装配默认注入 STOP DENY 消费 hook（仅当 DB 具备事务连接能力，
  // 假 DB/嵌入测试不受影响；`createRuntime` 注入时由调用方决定是否接消费路径）。
  const grantStopHook = typeof (pool as unknown as { connect?: unknown })?.connect === 'function'
    ? createGrantStopDecisionHook(pool as unknown as Pool, { origin: 'erp-tool-gate' })
    : null;
  let runtime: ErpMcpRuntime | null = null;
  let runtimeFailure: ErpError | null = null;
  let pending: Promise<ErpMcpRuntime> | null = null;

  /** 只读模式视图（失败收敛为错误码，不把原始异常/值写到日志或端点）。 */
  function modeReport(): { status: ErpAdapterModeStatus | null; configError: string | null } {
    try {
      return { status: resolveErpAdapterMode(env, undefined), configError: null };
    } catch (error) {
      return { status: null, configError: toErpError(error, ERP_ERROR_CODES.CONFIG_INVALID).code };
    }
  }

  // P0-7 QA F-01：启动即输出 erpAdapterMode / mockAllowed（runtime 仍懒构造：配置非法只影响 MCP 调用）。
  const startupReport = modeReport();
  const startupLog = {
    event: 'erp.adapter.mode',
    erpAdapterMode: startupReport.status?.adapterMode ?? null,
    modeSource: startupReport.status?.modeSource ?? null,
    mockAllowed: startupReport.status?.mockAllowed ?? null,
    guardState: startupReport.status?.guardState ?? null,
    production: startupReport.status?.production ?? null,
    productionSource: startupReport.status?.productionSource ?? null,
    configError: startupReport.configError,
    runtime: 'lazy',
  };
  if (startupReport.configError) {
    app.log.warn(startupLog, 'ERP adapter mode configuration is invalid; MCP calls will fail closed');
  } else if (startupReport.status?.guardState === 'mock_forbidden') {
    app.log.warn(startupLog, 'ERP mock mode is forbidden in production; MCP calls will fail closed until ERP_ADAPTER_MODE=real or ERP_ALLOW_MOCK_IN_PRODUCTION=true');
  } else {
    app.log.info(startupLog, 'ERP adapter mode resolved at startup (runtime is constructed lazily)');
  }

  /** 指定运行模式的守卫结论（与启动解析共用 production/exception 事实）。 */
  const guardForMode = (mode: 'mock' | 'real'): { mockAllowed: boolean; guardState: string } => {
    if (mode === 'real') return { mockAllowed: true, guardState: 'real' };
    const status = startupReport.status;
    if (!status?.production) return { mockAllowed: true, guardState: 'mock_allowed' };
    return status.allowMockInProduction
      ? { mockAllowed: true, guardState: 'mock_exception' }
      : { mockAllowed: false, guardState: 'mock_forbidden' };
  };

  async function getRuntime(): Promise<ErpMcpRuntime> {
    if (runtime) return runtime;
    if (runtimeFailure) throw runtimeFailure;
    if (!pending) {
      pending = Promise.resolve()
        .then(() => (options.createRuntime
          ? options.createRuntime()
          : createErpMcpRuntime({
              db: pool,
              env,
              nodeEnv: options.nodeEnv,
              ...(grantStopHook ? { onGrantStopDecision: grantStopHook } : {}),
            })))
        .then((created) => {
          runtime = created;
          app.log.info(
            {
              event: 'erp.adapter.runtime',
              erpAdapterMode: created.adapter.mode,
              erpBackend: created.adapter.backend,
              // task-83：写实现（默认 ssh-program）；便于部署时区分程序写与 DB UPDATE 回滚。
              erpWriteBackend: created.adapter.configView.writeBackend ?? null,
              ...guardForMode(created.adapter.mode),
            },
            'ERP MCP runtime initialized',
          );
          return created;
        })
        .catch((error: unknown) => {
          runtimeFailure = toErpError(error, ERP_ERROR_CODES.CONFIG_INVALID);
          throw runtimeFailure;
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

    // P1-7：工具调用必须带 RIT（契约 §4/§6）。initialize / tools/list / ping 不要求运行身份，
    // 但若带了 RIT 仍会验证（RIT 优先）；human JWT 在运行侧默认被拒（RUNTIME_IDENTITY_LEGACY_JWT=deny）。
    const toolCall = containsToolCall(req.body);
    const args = toolCallArgsOf(req.body);
    const authorization = await authorizeRuntimeOperation(req as any, {
      db: pool,
      audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
      action: 'erp.tool.invoke',
      resource: 'erp-mcp:tools/call',
      requiredScope: toolCall ? 'erp.tool.invoke' : null,
      requireIdentity: toolCall,
      sessionId: readOptionalString(args.sessionId),
      taskId: readOptionalString(args.taskId),
      grantId: readOptionalString(args.grantId),
      claimedDelegatedBy: readOptionalString(args.delegatedBy),
      requestId,
      auditDenials: toolCall,
    });
    attachRuntimeIdentityToRequest(req as any, authorization);
    if (!authorization.allowed) {
      const failure = authorization.error!;
      return reply.code(failure.status).send({
        jsonrpc: '2.0',
        id: (req.body as any)?.id ?? null,
        error: {
          code: -32001,
          message: failure.message,
          data: { code: failure.code, ...(failure.details ? { details: failure.details } : {}), requestId },
        },
      });
    }

    // RIT 路径用服务端派生的 actor（node/service）；否则沿用既有 `req.auth` 投影（legacy/P0）。
    const actor = authorization.identity
      ? erpActorFromRuntimeIdentity(authorization.identity)
      : erpActorFromAuth((req as { auth?: unknown }).auth);
    if (!actor) return reply.code(401).send(unauthorizedBody());

    let active: ErpMcpRuntime;
    try {
      active = await getRuntime();
    } catch (error) {
      const erpError = toErpError(error);
      return reply.code(503).send({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32002, message: 'ERP MCP server is not available', data: erpError.toJSON() },
      });
    }

    try {
      const runtimeActor: RuntimeActor | null = authorization.runtimeActor;
      // GAPC-P0-05：Grant 上下文来自已验证的 RIT 会话绑定（`identity.session.grantId`），
      // 不取请求体自报；工具门 PDP 每次据此读取权威 Grant 行。
      const grantId = authorization.identity?.session?.grantId ?? runtimeActor?.grantId ?? null;
      const response = await active.server.handle(req.body, { actor, requestId, runtimeActor, grantId });
      if (response === null) return reply.code(202).send();
      reply.header('cache-control', 'no-store');
      return reply.code(200).send(response);
    } catch (error) {
      return reply.code(500).send(toJsonRpcError(null, error));
    }
  });

  /**
   * P0-7 QA F-01：适配器模式只读观测（认证层由全局 `onRequest` + 本 handler 的 actor 校验共同保证）。
   * 只暴露模式/守卫状态；**不**返回 baseUrl/host/凭证/租户。
   */
  app.get(ERP_ADAPTER_STATUS_HTTP_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
    const actor = erpActorFromAuth((req as { auth?: unknown }).auth);
    if (!actor) return reply.code(401).send({ error: 'unauthorized' });
    const report = modeReport();
    const guard = report.status;
    const active = runtime;
    const effectiveMode = active ? active.adapter.mode : guard?.adapterMode ?? null;
    const effectiveGuard = effectiveMode ? guardForMode(effectiveMode) : null;
    const sshView = active?.adapter.configView.ssh;
    reply.header('cache-control', 'no-store');
    return reply.send({
      adapterMode: effectiveMode,
      backend: active?.adapter.backend ?? null,
      // task-83：写实现（ssh-program 默认 / db-update 回滚）；仅暴露模式与 pin 是否配置，不含凭证。
      writeBackend: active ? (active.adapter.configView.writeBackend ?? null) : null,
      writeMode: active ? (active.adapter.configView.writeMode ?? null) : null,
      sshHostKeyPinned: sshView && typeof sshView === 'object'
        ? Boolean((sshView as { hostKeyPinned?: unknown }).hostKeyPinned)
        : null,
      modeSource: guard?.modeSource ?? null,
      mockAllowed: effectiveGuard?.mockAllowed ?? guard?.mockAllowed ?? null,
      guardState: effectiveGuard?.guardState ?? guard?.guardState ?? null,
      production: guard?.production ?? null,
      productionSource: guard?.productionSource ?? null,
      nodeEnv: guard?.nodeEnv ?? null,
      deploymentEnv: guard?.deploymentEnv ?? null,
      allowMockInProduction: guard?.allowMockInProduction ?? null,
      runtime: active ? 'initialized' : runtimeFailure ? 'failed' : 'not_initialized',
      configError: report.configError,
    });
  });

  // Streamable HTTP 的 SSE 分支不提供：显式 405，避免客户端误以为有长连接。
  // 注意（P0-7 QA F-06）：生产全局 `onRequest` 在路由之前执行，**无有效身份时先 401**；
  // 带有效身份才会到达这里得到 405 + `allow: POST`。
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
          error: { code: -32000, message: 'this ERP MCP endpoint accepts POST JSON-RPC only (no SSE stream)' },
        }),
    });
  }

  app.addHook('onClose', async () => {
    const active = runtime;
    runtime = null;
    runtimeFailure = null;
    if (active) await active.close();
  });
}
