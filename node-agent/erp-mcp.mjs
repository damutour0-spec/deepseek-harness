// ERP MCP（P0-7 / task-75）：节点 DSH 会话的 ERP MCP server 注册配置生成。
//
// 结论（2026-11-25 本机 DSH 0.2.2-rc.1 调研）：
//   - DSH 侧无「MCP 工具白名单」配置字段；`@deepseek-ai/dsh-mcp-client` 只支持
//     transport=stdio|streamable-http、serverName、url/headers（或 command/args/env）。
//   - 因此白名单由两层实现：
//       1) 本模块只注册治理面 ERP MCP 端点，并把 5 个 ERP 工具的公共名固定为常量；
//       2) `@mfg/erp-mcp-tool-scope`（bundles/）在 Agent 作用域执行 allowlist：
//          非白名单的 `mcp__erp__*` 工具不可见（tools.restrict），调用也会被 guard 拒绝。
//   - token 不写入 patch 文件：config 中使用 DSH Loader 的 `!!js` 表达式表示法
//     `{ __jsExpr: '`Bearer ${process.env.ERP_MCP_TOKEN}`' }`，值只在 DSH 子进程环境中出现。
//     node-agent 把受控 env / ERP_MCP_TOKEN_FILE 读到的值只注入 DSH 子进程 env，不落仓库、不写日志。
//
// 本模块是纯函数 + 无副作用解析器，便于单测；生产接线见 node-agent.mjs。
//
// P1-19：`RUNTIME_IDENTITY_ENABLED=true` 时 Bearer 使用节点 RIT（`options.rit.token`），
// legacy JWT/file 回退默认关闭（fail-closed）；`erp-mcp.jwt` 可随 RIT 全量切换后退役。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isRitLegacyFallbackEnabled, isRuntimeIdentityEnabled, ritTokenOf } from './rit.mjs';

export const ERP_MCP_ENABLED_ENV = 'ERP_MCP_ENABLED';
export const ERP_MCP_URL_ENV = 'ERP_MCP_URL';
export const ERP_MCP_TOKEN_ENV = 'ERP_MCP_TOKEN';
export const ERP_MCP_TOKEN_FILE_ENV = 'ERP_MCP_TOKEN_FILE';
/** 每任务会话/任务上下文（只放引用 id，不放授权结论；治理面仍以签名 Manifest 为准）。 */
export const ERP_MCP_SESSION_ID_ENV = 'ERP_MCP_SESSION_ID';
export const ERP_MCP_TASK_ID_ENV = 'ERP_MCP_TASK_ID';
/** W4B-F7：会话/任务引用缺失标记（缺项名，不含值）；非空即表示本次不得注册 ERP 工具。 */
export const ERP_MCP_CONTEXT_MISSING_ENV = 'ERP_MCP_CONTEXT_MISSING';
export const ERP_SESSION_ID_HEADER = 'x-eaagp-session-id';
export const ERP_TASK_ID_HEADER = 'x-eaagp-task-id';
export const ERP_CLIENT_ROW_ID = 'erp-mcp-client';
export const ERP_SCOPE_ROW_ID = 'erp-mcp-tool-scope';

/** 治理面 MCP HTTP 端点（契约 phase2-erp-mcp-adapter §4.1 / §4.7.1）。 */
export const ERP_MCP_PATH = '/api/v1/integrations/erp/mcp';
/** DSH 侧 serverName；模型可见工具名为 `mcp__erp__<rawName 归一化>`。 */
export const ERP_MCP_SERVER_NAME = 'erp';
/** DSH 原生 MCP client 插件。 */
export const ERP_MCP_CLIENT_PLUGIN = '@deepseek-ai/dsh-mcp-client';
/** 节点本地白名单执行插件。 */
export const ERP_MCP_SCOPE_PLUGIN = '@mfg/erp-mcp-tool-scope';

/** 治理面 ERP MCP 唯一暴露的 5 个工具（raw MCP name，顺序与 tools/list 稳定一致）。 */
export const ERP_MCP_TOOL_NAMES = Object.freeze([
  'erp.query_work_order',
  'erp.query_work_order_materials',
  'erp.query_inventory_availability',
  'eaagp.check_kitting',
  'erp.update_work_order_status',
]);

const TRUTHY = new Set(['1', 'true', 'on', 'yes']);
const PUBLIC_NAME_MAX = 64;
const PUBLIC_NAME_HASH_LENGTH = 12;
const INVALID_PUBLIC_NAME_CHARS = /[^A-Za-z0-9_-]/g;

/**
 * DSH mcp-client 的公共工具名契约（与 `@deepseek-ai/dsh-mcp-client` 源码一致）：
 * `mcp__<server>__<raw>`，把非法字符替换为 `_`；发生替换或超过 64 字符时追加
 * 12 位 sha256 前缀，保证不同 (server, raw) 不会折叠为同一公开名。
 * ERP 工具 raw name 含 `.`，因此公开名一定带哈希后缀（例如
 * `mcp__erp__erp_query_work_order_0a27ca4f842a`）。
 */
export function mcpPublicToolName(serverName, rawName) {
  const server = String(serverName ?? '');
  const raw = String(rawName ?? '');
  const joined = `mcp__${server}__${raw}`;
  const normalized = joined.replace(INVALID_PUBLIC_NAME_CHARS, '_');
  if (normalized === joined && normalized.length <= PUBLIC_NAME_MAX) return normalized;
  const hash = createHash('sha256').update(`${server}\u0000${raw}`).digest('hex').slice(0, PUBLIC_NAME_HASH_LENGTH);
  return `${normalized.slice(0, PUBLIC_NAME_MAX - PUBLIC_NAME_HASH_LENGTH - 1)}_${hash}`;
}

/** 节点注册的 5 个 ERP 工具公共名（白名单 + 证据使用）。 */
export const ERP_MCP_PUBLIC_TOOL_NAMES = Object.freeze(
  ERP_MCP_TOOL_NAMES.map((name) => mcpPublicToolName(ERP_MCP_SERVER_NAME, name)),
);

export const isErpMcpEnabled = (env = process.env) =>
  TRUTHY.has(String(env?.[ERP_MCP_ENABLED_ENV] ?? '').trim().toLowerCase());

const isLoopbackHost = (hostname) => {
  const host = String(hostname ?? '').replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
};

const controlPlaneBase = (env) => String(env?.CONTROL_PLANE ?? 'http://localhost:3000').trim().replace(/\/+$/, '');

/**
 * 解析并校验 ERP MCP HTTP 端点。
 * - 默认 `<CONTROL_PLANE>/api/v1/integrations/erp/mcp`；`ERP_MCP_URL` 可覆盖（反代前缀允许）。
 * - 只接受 http/https，拒绝内嵌凭证、query、fragment；path 必须以契约端点结尾。
 * - production 下非 loopback 必须 https（token 不应走明文）。
 * @returns {{url: string|null, source: 'env'|'control-plane', error: string|null}}
 */
export function resolveErpMcpUrl(env = process.env, options = {}) {
  const deploymentEnv = String(options.deploymentEnv ?? env?.DEPLOYMENT_ENV ?? 'development').trim().toLowerCase();
  const configured = typeof env?.[ERP_MCP_URL_ENV] === 'string' ? env[ERP_MCP_URL_ENV].trim() : '';
  const source = configured ? 'env' : 'control-plane';
  let text = configured;
  if (!text) {
    const base = controlPlaneBase(env);
    if (!base) return { url: null, source, error: 'CONTROL_PLANE is empty and ERP_MCP_URL is not set' };
    text = `${base}${ERP_MCP_PATH}`;
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return { url: null, source, error: 'ERP_MCP_URL must be an absolute URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { url: null, source, error: 'ERP_MCP_URL must use http or https' };
  }
  if (parsed.username || parsed.password) {
    return { url: null, source, error: 'ERP_MCP_URL must not embed credentials' };
  }
  if (parsed.search || parsed.hash) {
    return { url: null, source, error: 'ERP_MCP_URL must not carry query or fragment' };
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  if (pathname !== ERP_MCP_PATH && !pathname.endsWith(ERP_MCP_PATH)) {
    return { url: null, source, error: `ERP_MCP_URL path must end with ${ERP_MCP_PATH}` };
  }
  if (deploymentEnv === 'production' && parsed.protocol !== 'https:' && !isLoopbackHost(parsed.hostname)) {
    return { url: null, source, error: 'ERP_MCP_URL must use https outside loopback in production' };
  }
  parsed.pathname = pathname;
  parsed.search = '';
  parsed.hash = '';
  return { url: parsed.href, source, error: null };
}

/**
 * 解析 MCP JWT。优先 `ERP_MCP_TOKEN`，其次 `ERP_MCP_TOKEN_FILE`（受控文件/SecretRef 挂载）。
 * 错误信息只描述“缺失/不可读”，绝不包含 token 内容。
 * @returns {{token: string|null, source: 'env'|'file'|null, error: string|null}}
 */
export function resolveErpMcpToken(env = process.env, options = {}) {
  const readFile = options.readFile ?? readFileSync;
  const direct = typeof env?.[ERP_MCP_TOKEN_ENV] === 'string' ? env[ERP_MCP_TOKEN_ENV].trim() : '';
  if (direct) return { token: direct, source: 'env', error: null };
  const file = typeof env?.[ERP_MCP_TOKEN_FILE_ENV] === 'string' ? env[ERP_MCP_TOKEN_FILE_ENV].trim() : '';
  if (file) {
    try {
      const text = String(readFile(file, 'utf8')).trim();
      if (!text) return { token: null, source: 'file', error: 'ERP_MCP_TOKEN_FILE is empty' };
      return { token: text, source: 'file', error: null };
    } catch (error) {
      return { token: null, source: 'file', error: `ERP_MCP_TOKEN_FILE cannot be read (${error?.code ?? 'error'})` };
    }
  }
  return { token: null, source: null, error: `${ERP_MCP_TOKEN_ENV} or ${ERP_MCP_TOKEN_FILE_ENV} is required` };
}

/**
 * DSH mcp-client 行。`headers` 里的 `__jsExpr` 标记对象由 DSH Loader 在装载时求值；
 * patch 文件里没有 token，也没有静态写死的跨任务会话/任务引用（任务级 patch 再覆盖或 fail-closed 移除）。
 */
export function erpMcpClientRow(url) {
  return {
    id: ERP_CLIENT_ROW_ID,
    name: ERP_MCP_CLIENT_PLUGIN,
    config: {
      serverName: ERP_MCP_SERVER_NAME,
      transport: 'streamable-http',
      url,
      headers: {
        Authorization: { __jsExpr: '`Bearer ${process.env.ERP_MCP_TOKEN}`' },
        [ERP_SESSION_ID_HEADER]: { __jsExpr: '`${process.env.ERP_MCP_SESSION_ID ?? ""}`' },
        [ERP_TASK_ID_HEADER]: { __jsExpr: '`${process.env.ERP_MCP_TASK_ID ?? ""}`' },
      },
      toolCallTimeoutMs: 60000,
      failOnStartupError: false,
      maxInstructionBytes: 32768,
      reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
    },
  };
}

/** 节点白名单执行插件行：只允许 5 个 ERP 工具在 Agent 作用域可见/可调用。 */
export function erpMcpScopeRow() {
  return {
    id: ERP_SCOPE_ROW_ID,
    name: ERP_MCP_SCOPE_PLUGIN,
    config: {
      serverName: ERP_MCP_SERVER_NAME,
      toolAllow: [...ERP_MCP_TOOL_NAMES],
      allowedTools: [...ERP_MCP_PUBLIC_TOOL_NAMES],
    },
  };
}

/**
 * 解析本次节点运行的 ERP MCP 注册状态。
 *
 * fail-open（不阻塞会话启动）与 fail-closed（不注册不自证的端点）的边界：
 * - `ERP_MCP_ENABLED` 未开启 → disabled，不生成任何行；
 * - 已开启但 URL/token 配置不完整 → skipped，不生成行并给出可解释 reason；
 * - 配置完整 → registered，生成 mcp-client + 白名单两行；MCP 运行期不可达时
 *   `failOnStartupError:false` 保证 DSH 会话仍启动，由 mcp-client 记录连接错误并重连。
 *
 * @returns {{enabled:boolean, state:'disabled'|'skipped'|'registered', reason:string|null,
 *   url:string|null, tokenSource:'rit'|'env'|'file'|null, row:object|null, scopeRow:object|null,
 *   dshEnv:Record<string,string>, publicToolNames:string[], warnings:string[]}}
 */
export function resolveErpMcpRegistration(env = process.env, options = {}) {
  const enabled = isErpMcpEnabled(env);
  const base = {
    enabled,
    state: 'disabled',
    reason: null,
    url: null,
    tokenSource: null,
    row: null,
    scopeRow: null,
    dshEnv: {},
    publicToolNames: [...ERP_MCP_PUBLIC_TOOL_NAMES],
    warnings: [],
  };
  if (!enabled) {
    return { ...base, reason: `${ERP_MCP_ENABLED_ENV} is not enabled` };
  }
  const url = resolveErpMcpUrl(env, options);
  const ritMode = isRuntimeIdentityEnabled(env);
  const ritToken = ritTokenOf(options.rit);
  if (ritMode && ritToken) {
    if (url.error) {
      return { ...base, state: 'skipped', reason: url.error, url: url.url ?? null, tokenSource: 'rit' };
    }
    return {
      ...base,
      state: 'registered',
      url: url.url,
      tokenSource: 'rit',
      row: erpMcpClientRow(url.url),
      scopeRow: erpMcpScopeRow(),
      // 仅供 DSH 子进程 env 使用；spawn 时会用当前 RIT 覆盖（避免长任务使用临近过期 token）。
      dshEnv: { [ERP_MCP_TOKEN_ENV]: ritToken },
    };
  }
  const token = resolveErpMcpToken(env, options);
  if (ritMode) {
    // RIT 已启用但当前拿不到 token：默认 fail-closed，不静默回退到 legacy JWT。
    if (!isRitLegacyFallbackEnabled(env)) {
      return {
        ...base,
        state: 'skipped',
        reason: `RIT unavailable (${options.rit?.reason ?? 'runtime identity not acquired'}); `
          + 'legacy ERP_MCP_TOKEN/ERP_MCP_TOKEN_FILE fallback is disabled',
        url: url.url ?? null,
      };
    }
    base.warnings.push(
      `RIT unavailable (${options.rit?.reason ?? 'runtime identity not acquired'}); using legacy ERP_MCP_TOKEN (RIT_LEGACY_FALLBACK=true)`,
    );
  }
  const problems = [url.error, token.error].filter(Boolean);
  if (problems.length > 0) {
    return {
      ...base,
      state: 'skipped',
      reason: problems.join('; '),
      url: url.url ?? null,
      tokenSource: token.source ?? null,
    };
  }
  return {
    ...base,
    state: 'registered',
    url: url.url,
    tokenSource: token.source,
    row: erpMcpClientRow(url.url),
    scopeRow: erpMcpScopeRow(),
    // 仅供 DSH 子进程 env 使用：不进入 patch、不进入日志。
    dshEnv: { [ERP_MCP_TOKEN_ENV]: token.token },
  };
}

/** 需要追加到 DSH Cordis patch 的行（未 registered 时为空）。 */
export function erpMcpPatchRows(registration) {
  if (!registration || registration.state !== 'registered' || !registration.row) return [];
  return registration.scopeRow ? [registration.row, registration.scopeRow] : [registration.row];
}

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const insertRowsOf = (document) => {
  const first = Array.isArray(document) ? document[0] : null;
  return Array.isArray(first?.insert) ? first.insert : null;
};

const cloneDocument = (document) => JSON.parse(JSON.stringify(document));

const isErpRow = (row) => isRecord(row) && (row.id === ERP_CLIENT_ROW_ID || row.id === ERP_SCOPE_ROW_ID);

/**
 * 每任务会话/任务上下文 env 片段（只在该次 ERP 已注册时提供）。
 * 治理面用它们定位 SessionManifest/TaskRun；值不是授权结论，校验失败即 DENY。
 * W4B-F7：缺任一引用时额外写 `ERP_MCP_CONTEXT_MISSING`（缺项名，不含值）——
 * 节点据此不注册 ERP 工具、不发送无归属请求（fail-closed）。
 */
export function erpMcpTaskContextEnv(registration, input = {}) {
  if (!registration || registration.state !== 'registered') return {};
  const sessionId = String(input.sessionId ?? '').trim();
  const taskId = String(input.taskId ?? '').trim();
  const missing = [sessionId ? null : 'sessionId', taskId ? null : 'taskId'].filter(Boolean);
  return {
    [ERP_MCP_SESSION_ID_ENV]: sessionId,
    [ERP_MCP_TASK_ID_ENV]: taskId,
    [ERP_MCP_CONTEXT_MISSING_ENV]: missing.join(','),
  };
}

/**
 * W4B-F7：把本次 TaskRun 的会话/任务引用写成 `erp-mcp-client` 的显式头值
 * （Authorization 仍是 env 表达式，token 绝不落盘）。
 * @returns {object[]|null} 新文档；缺 session/task 或没有 ERP 行时返回 null（调用方按 fail-closed 处理）。
 */
export function patchWithErpContext(patch, context = {}) {
  const sessionId = typeof context.sessionId === 'string' ? context.sessionId.trim() : '';
  const taskId = typeof context.taskId === 'string' ? context.taskId.trim() : '';
  if (!sessionId || !taskId) return null;
  const rows = insertRowsOf(patch);
  if (!rows) return null;
  const row = rows.find((item) => isRecord(item) && item.id === ERP_CLIENT_ROW_ID);
  if (!isRecord(row) || !isRecord(row.config)) return null;
  const document = cloneDocument(patch);
  const target = insertRowsOf(document).find((item) => isRecord(item) && item.id === ERP_CLIENT_ROW_ID);
  target.config.headers = {
    ...(isRecord(target.config.headers) ? target.config.headers : {}),
    [ERP_SESSION_ID_HEADER]: sessionId,
    [ERP_TASK_ID_HEADER]: taskId,
  };
  return document;
}

/**
 * W4B-F7 fail-closed 变体：整行移除 ERP 注册（工具不出现 → 模型无法发起无归属 ERP 调用）。
 * @returns {object[]|null} 新文档；本来就没有 ERP 行时返回 null（无需改写）。
 */
export function patchWithoutErpRows(patch) {
  const rows = insertRowsOf(patch);
  if (!rows || !rows.some(isErpRow)) return null;
  const document = cloneDocument(patch);
  document[0].insert = document[0].insert.filter((row) => !isErpRow(row));
  return document;
}

/** 可解释的 ERP 任务上下文日志摘要（只放引用/来源，不含凭据）。 */
export function describeErpTaskContext(context = {}) {
  const taskId = typeof context.taskId === 'string' ? context.taskId.trim() : '';
  const sessionId = typeof context.sessionId === 'string' ? context.sessionId.trim() : '';
  if (sessionId && taskId) {
    return `ERP 上下文完整：sessionId=${sessionId} source=${context.sessionSource ?? 'unknown'} taskId=${taskId}`;
  }
  const missing = [sessionId ? null : 'sessionId', taskId ? null : 'taskId'].filter(Boolean);
  const reason = context.reason ? ` ${context.reason}` : '';
  const tried = (context.tried ?? []).join('→') || '-';
  return `ERP 上下文缺失（${missing.join('/')}）${reason}；已尝试 ${tried}；本次不注册 ERP 工具（fail-closed，不发送无归属请求）`;
}

/**
 * 部署期端点探测（不阻塞后续启动）：initialize + tools/list，校验治理面当前真的只暴露
 * 这 5 个工具。失败/超时只返回可解释原因（绝不含 token），由调用方记录 warning 后继续
 * 注册——MCP 暂时不可用不应阻塞 DSH 会话启动。
 *
 * @returns {Promise<{ok:boolean, reason:string|null, toolNames:string[], missing:string[],
 *   extra:string[], expected:string[], toolSetMatches:boolean}>}
 */
export async function probeErpMcpEndpoint(registration, options = {}) {
  const expected = [...ERP_MCP_TOOL_NAMES];
  const fail = (reason) => ({
    ok: false, reason, toolNames: [], missing: [], extra: [], expected, toolSetMatches: false,
  });
  if (!registration || registration.state !== 'registered' || !registration.url) {
    return fail('erp MCP is not registered');
  }
  // `options.token` 允许部署期用刚取到的 RIT 探测（注册状态的 dshEnv 可能来自更早的签发）。
  const token = typeof options.token === 'string' && options.token.trim()
    ? options.token.trim()
    : registration.dshEnv?.[ERP_MCP_TOKEN_ENV];
  if (!token) return fail(`${ERP_MCP_TOKEN_ENV} is not available for the probe`);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') return fail('fetch is not available');
  const timeoutMs = Number(options.timeoutMs ?? 2500);
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller && timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json',
    authorization: `Bearer ${token}`,
  };
  const post = async (body) => {
    const response = await fetchImpl(registration.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {}),
    });
    return response;
  };
  try {
    const initialized = await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'eaagp-node-agent', version: '1.0.0' },
      },
    });
    if (!initialized?.ok) return fail(`initialize returned HTTP ${initialized?.status ?? 'unknown'}`);
    const listed = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    if (!listed?.ok) return fail(`tools/list returned HTTP ${listed?.status ?? 'unknown'}`);
    const payload = await listed.json();
    const toolNames = (payload?.result?.tools ?? []).map((tool) => String(tool?.name ?? '')).filter(Boolean);
    if (toolNames.length === 0) return fail('tools/list returned no tools');
    const missing = expected.filter((name) => !toolNames.includes(name));
    const extra = toolNames.filter((name) => !expected.includes(name));
    return {
      ok: true,
      reason: null,
      toolNames,
      missing,
      extra,
      expected,
      toolSetMatches: missing.length === 0 && extra.length === 0,
    };
  } catch (error) {
    const reason = error?.name === 'AbortError'
      ? `timeout after ${timeoutMs}ms`
      : String(error?.code ?? error?.message ?? 'probe failed');
    return fail(reason);
  } finally {
    if (timer) clearTimeout(timer);
  }
}


/** 可安全写入日志的一行状态摘要（不含 token）。 */
export function describeErpMcpRegistration(registration) {
  if (!registration) return 'erp MCP registration state unavailable';
  if (registration.state === 'registered') {
    return `erp MCP registration enabled: server=${ERP_MCP_SERVER_NAME} url=${registration.url} `
      + `tokenSource=${registration.tokenSource} tools=${registration.publicToolNames.length}`;
  }
  const prefix = registration.state === 'skipped' ? 'erp MCP registration skipped' : 'erp MCP registration disabled';
  return `${prefix}: ${registration.reason ?? 'no reason recorded'}`;
}
