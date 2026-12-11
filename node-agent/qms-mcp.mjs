// QMS MCP（P1-16）：节点 DSH 会话的 QMS MCP server 注册配置生成。
//
// 与 P0-7 ERP（`erp-mcp.mjs`）同构，差异只在「单工具 + 会话/任务归属」：
//   - 治理面 QMS 端点只暴露 1 个只读工具 `qms.search_quality_records`；
//   - QMS 工具门要求 **SessionManifest(TOOL) + Grant 精确版本 + dataScopes** 才能执行，因此
//     节点必须把本次调用的 sessionId/taskId 带给治理面。做法与 ERP token 相同：
//     patch 里写 Loader `!!js` 表达式（JSON 等价表示 `{ __jsExpr: ... }`），值只出现在
//     DSH 子进程环境变量里；node-agent 每任务 spawn 一个 DSH 进程，因此天然是每任务上下文。
//   - 白名单由两层实现：本模块固定 1 个公共名；`@mfg/qms-mcp-tool-scope` 在 Agent 作用域
//     执行 allowlist（非白名单 `mcp__qms__*` 不可见，调用也被 guard 拒绝）。
//
// 本模块是纯函数 + 无副作用解析器，便于单测；生产接线见 node-agent.mjs。
//
// P1-19：`RUNTIME_IDENTITY_ENABLED=true` 时 Bearer 使用节点 RIT（`options.rit.token`），
// scope 需含 `qms.tool.invoke`；legacy JWT/file 回退默认关闭（fail-closed）。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isRitLegacyFallbackEnabled, isRuntimeIdentityEnabled, ritTokenOf } from './rit.mjs';

export const QMS_MCP_ENABLED_ENV = 'QMS_MCP_ENABLED';
export const QMS_MCP_URL_ENV = 'QMS_MCP_URL';
export const QMS_MCP_TOKEN_ENV = 'QMS_MCP_TOKEN';
export const QMS_MCP_TOKEN_FILE_ENV = 'QMS_MCP_TOKEN_FILE';
/** 每任务会话/任务上下文（只放引用 id，不放授权结论；治理面仍以签名 Manifest 为准）。 */
export const QMS_MCP_SESSION_ID_ENV = 'QMS_MCP_SESSION_ID';
export const QMS_MCP_TASK_ID_ENV = 'QMS_MCP_TASK_ID';
/** P1-21：会话/任务引用缺失标记（缺项名，不含值）；非空即表示本次不得注册 QMS 工具。 */
export const QMS_MCP_CONTEXT_MISSING_ENV = 'QMS_MCP_CONTEXT_MISSING';
export const QMS_SESSION_ID_HEADER = 'x-eaagp-session-id';
export const QMS_TASK_ID_HEADER = 'x-eaagp-task-id';

/** 治理面 QMS MCP HTTP 端点（契约 phase2-p1-tool-implementation-notes §11）。 */
export const QMS_MCP_PATH = '/api/v1/integrations/qms/mcp';
/** DSH 侧 serverName；模型可见工具名为 `mcp__qms__<rawName 归一化>`。 */
export const QMS_MCP_SERVER_NAME = 'qms';
/** DSH 原生 MCP client 插件。 */
export const QMS_MCP_CLIENT_PLUGIN = '@deepseek-ai/dsh-mcp-client';
/** 节点本地白名单执行插件。 */
export const QMS_MCP_SCOPE_PLUGIN = '@mfg/qms-mcp-tool-scope';

/** 治理面 QMS MCP 唯一暴露的工具（raw MCP name）。 */
export const QMS_MCP_TOOL_NAMES = Object.freeze(['qms.search_quality_records']);

const TRUTHY = new Set(['1', 'true', 'on', 'yes']);
const PUBLIC_NAME_MAX = 64;
const PUBLIC_NAME_HASH_LENGTH = 12;
const INVALID_PUBLIC_NAME_CHARS = /[^A-Za-z0-9_-]/g;

/**
 * DSH mcp-client 的公共工具名契约（与 `@deepseek-ai/dsh-mcp-client` 源码一致）：
 * `mcp__<server>__<raw>`，非法字符替换为 `_`；发生替换或超过 64 字符时追加 12 位 sha256 前缀。
 * QMS 工具 raw name 含 `.`，因此公开名带哈希后缀 `mcp__qms__qms_search_quality_records_1fd2ccbc2400`。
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

/** 节点注册的 QMS 工具公共名（白名单 + 证据使用）。 */
export const QMS_MCP_PUBLIC_TOOL_NAMES = Object.freeze(
  QMS_MCP_TOOL_NAMES.map((name) => mcpPublicToolName(QMS_MCP_SERVER_NAME, name)),
);

export const isQmsMcpEnabled = (env = process.env) =>
  TRUTHY.has(String(env?.[QMS_MCP_ENABLED_ENV] ?? '').trim().toLowerCase());

const isLoopbackHost = (hostname) => {
  const host = String(hostname ?? '').replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
};

const controlPlaneBase = (env) => String(env?.CONTROL_PLANE ?? 'http://localhost:3000').trim().replace(/\/+$/, '');

/**
 * 解析并校验 QMS MCP HTTP 端点。
 * - 默认 `<CONTROL_PLANE>/api/v1/integrations/qms/mcp`；`QMS_MCP_URL` 可覆盖（反代前缀允许）。
 * - 只接受 http/https，拒绝内嵌凭证、query、fragment；path 必须以契约端点结尾。
 * - production 下非 loopback 必须 https（token 不应走明文）。
 * @returns {{url: string|null, source: 'env'|'control-plane', error: string|null}}
 */
export function resolveQmsMcpUrl(env = process.env, options = {}) {
  const deploymentEnv = String(options.deploymentEnv ?? env?.DEPLOYMENT_ENV ?? 'development').trim().toLowerCase();
  const configured = typeof env?.[QMS_MCP_URL_ENV] === 'string' ? env[QMS_MCP_URL_ENV].trim() : '';
  const source = configured ? 'env' : 'control-plane';
  let text = configured;
  if (!text) {
    const base = controlPlaneBase(env);
    if (!base) return { url: null, source, error: 'CONTROL_PLANE is empty and QMS_MCP_URL is not set' };
    text = `${base}${QMS_MCP_PATH}`;
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return { url: null, source, error: 'QMS_MCP_URL must be an absolute URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { url: null, source, error: 'QMS_MCP_URL must use http or https' };
  }
  if (parsed.username || parsed.password) {
    return { url: null, source, error: 'QMS_MCP_URL must not embed credentials' };
  }
  if (parsed.search || parsed.hash) {
    return { url: null, source, error: 'QMS_MCP_URL must not carry query or fragment' };
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  if (pathname !== QMS_MCP_PATH && !pathname.endsWith(QMS_MCP_PATH)) {
    return { url: null, source, error: `QMS_MCP_URL path must end with ${QMS_MCP_PATH}` };
  }
  if (deploymentEnv === 'production' && parsed.protocol !== 'https:' && !isLoopbackHost(parsed.hostname)) {
    return { url: null, source, error: 'QMS_MCP_URL must use https outside loopback in production' };
  }
  parsed.pathname = pathname;
  parsed.search = '';
  parsed.hash = '';
  return { url: parsed.href, source, error: null };
}

/**
 * 解析 MCP 凭证。优先 `QMS_MCP_TOKEN`，其次 `QMS_MCP_TOKEN_FILE`（受控文件/SecretRef 挂载）。
 * 错误信息只描述“缺失/不可读”，绝不包含 token 内容。
 * @returns {{token: string|null, source: 'env'|'file'|null, error: string|null}}
 */
export function resolveQmsMcpToken(env = process.env, options = {}) {
  const readFile = options.readFile ?? readFileSync;
  const direct = typeof env?.[QMS_MCP_TOKEN_ENV] === 'string' ? env[QMS_MCP_TOKEN_ENV].trim() : '';
  if (direct) return { token: direct, source: 'env', error: null };
  const file = typeof env?.[QMS_MCP_TOKEN_FILE_ENV] === 'string' ? env[QMS_MCP_TOKEN_FILE_ENV].trim() : '';
  if (file) {
    try {
      const text = String(readFile(file, 'utf8')).trim();
      if (!text) return { token: null, source: 'file', error: 'QMS_MCP_TOKEN_FILE is empty' };
      return { token: text, source: 'file', error: null };
    } catch (error) {
      return { token: null, source: 'file', error: `QMS_MCP_TOKEN_FILE cannot be read (${error?.code ?? 'error'})` };
    }
  }
  return { token: null, source: null, error: `${QMS_MCP_TOKEN_ENV} or ${QMS_MCP_TOKEN_FILE_ENV} is required` };
}

/**
 * DSH mcp-client 行。`headers` 里的 `__jsExpr` 标记对象由 DSH Loader 在装载时求值；
 * patch 文件里没有 token、也没有会话/任务明文（值只来自 DSH 子进程 env）。
 */
export function qmsMcpClientRow(url) {
  return {
    id: 'qms-mcp-client',
    name: QMS_MCP_CLIENT_PLUGIN,
    config: {
      serverName: QMS_MCP_SERVER_NAME,
      transport: 'streamable-http',
      url,
      headers: {
        Authorization: { __jsExpr: '`Bearer ${process.env.QMS_MCP_TOKEN}`' },
        [QMS_SESSION_ID_HEADER]: { __jsExpr: '`${process.env.QMS_MCP_SESSION_ID ?? ""}`' },
        [QMS_TASK_ID_HEADER]: { __jsExpr: '`${process.env.QMS_MCP_TASK_ID ?? ""}`' },
      },
      toolCallTimeoutMs: 60000,
      // QMS 只读单工具；连接失败不阻塞 DSH 会话（由 mcp-client 记录错误并按策略重连）。
      failOnStartupError: false,
      maxInstructionBytes: 32768,
      reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
    },
  };
}

/** 节点白名单执行插件行：只允许 1 个 QMS 只读工具在 Agent 作用域可见/可调用。 */
export function qmsMcpScopeRow() {
  return {
    id: 'qms-mcp-tool-scope',
    name: QMS_MCP_SCOPE_PLUGIN,
    config: {
      serverName: QMS_MCP_SERVER_NAME,
      toolAllow: [...QMS_MCP_TOOL_NAMES],
      allowedTools: [...QMS_MCP_PUBLIC_TOOL_NAMES],
    },
  };
}

/**
 * 解析本次节点运行的 QMS MCP 注册状态（fail-open 启动 / fail-closed 不注册半配置端点）：
 * - `QMS_MCP_ENABLED` 未开启 → disabled，不生成任何行；
 * - 已开启但 URL/token 不完整 → skipped，不生成行并给出可解释 reason；
 * - 配置完整 → registered，生成 mcp-client + 白名单两行；运行期不可达时 `failOnStartupError:false`
 *   保证 DSH 会话仍启动。
 *
 * @returns {{enabled:boolean, state:'disabled'|'skipped'|'registered', reason:string|null,
 *   url:string|null, tokenSource:'rit'|'env'|'file'|null, row:object|null, scopeRow:object|null,
 *   dshEnv:Record<string,string>, publicToolNames:string[], warnings:string[]}}
 */
export function resolveQmsMcpRegistration(env = process.env, options = {}) {
  const enabled = isQmsMcpEnabled(env);
  const base = {
    enabled,
    state: 'disabled',
    reason: null,
    url: null,
    tokenSource: null,
    row: null,
    scopeRow: null,
    dshEnv: {},
    publicToolNames: [...QMS_MCP_PUBLIC_TOOL_NAMES],
    warnings: [],
  };
  if (!enabled) {
    return { ...base, reason: `${QMS_MCP_ENABLED_ENV} is not enabled` };
  }
  const url = resolveQmsMcpUrl(env, options);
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
      row: qmsMcpClientRow(url.url),
      scopeRow: qmsMcpScopeRow(),
      // 仅供 DSH 子进程 env 使用；spawn 时会用当前 RIT 覆盖（避免长任务使用临近过期 token）。
      dshEnv: { [QMS_MCP_TOKEN_ENV]: ritToken },
    };
  }
  const token = resolveQmsMcpToken(env, options);
  if (ritMode) {
    // RIT 已启用但当前拿不到 token：默认 fail-closed，不静默回退到 legacy JWT。
    if (!isRitLegacyFallbackEnabled(env)) {
      return {
        ...base,
        state: 'skipped',
        reason: `RIT unavailable (${options.rit?.reason ?? 'runtime identity not acquired'}); `
          + 'legacy QMS_MCP_TOKEN/QMS_MCP_TOKEN_FILE fallback is disabled',
        url: url.url ?? null,
      };
    }
    base.warnings.push(
      `RIT unavailable (${options.rit?.reason ?? 'runtime identity not acquired'}); using legacy QMS_MCP_TOKEN (RIT_LEGACY_FALLBACK=true)`,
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
    row: qmsMcpClientRow(url.url),
    scopeRow: qmsMcpScopeRow(),
    // 仅供 DSH 子进程 env 使用：不进入 patch、不进入日志。
    dshEnv: { [QMS_MCP_TOKEN_ENV]: token.token },
  };
}

/** 需要追加到 DSH Cordis patch 的行（未 registered 时为空）。 */
export function qmsMcpPatchRows(registration) {
  if (!registration || registration.state !== 'registered' || !registration.row) return [];
  return registration.scopeRow ? [registration.row, registration.scopeRow] : [registration.row];
}

/**
 * 每任务会话/任务上下文 env 片段（只在该次 QMS 已注册时提供）。
 * 治理面用它们定位 SessionManifest/TaskRun；值不是授权结论，校验失败即 DENY。
 * P1-21：缺任一引用时额外写 `QMS_MCP_CONTEXT_MISSING`（缺项名，不含值）——
 * 节点据此不注册 QMS 工具、不发送无归属请求（fail-closed）。
 */
export function qmsMcpTaskContextEnv(registration, input = {}) {
  if (!registration || registration.state !== 'registered') return {};
  const sessionId = String(input.sessionId ?? '').trim();
  const taskId = String(input.taskId ?? '').trim();
  const missing = [sessionId ? null : 'sessionId', taskId ? null : 'taskId'].filter(Boolean);
  return {
    [QMS_MCP_SESSION_ID_ENV]: sessionId,
    [QMS_MCP_TASK_ID_ENV]: taskId,
    [QMS_MCP_CONTEXT_MISSING_ENV]: missing.join(','),
  };
}

/**
 * 部署期端点探测（不阻塞后续启动）：initialize + tools/list，校验治理面当前真的只暴露
 * 这 1 个工具。失败/超时只返回可解释原因（绝不含 token）。
 *
 * @returns {Promise<{ok:boolean, reason:string|null, toolNames:string[], missing:string[],
 *   extra:string[], expected:string[], toolSetMatches:boolean}>}
 */
export async function probeQmsMcpEndpoint(registration, options = {}) {
  const expected = [...QMS_MCP_TOOL_NAMES];
  const fail = (reason) => ({
    ok: false, reason, toolNames: [], missing: [], extra: [], expected, toolSetMatches: false,
  });
  if (!registration || registration.state !== 'registered' || !registration.url) {
    return fail('qms MCP is not registered');
  }
  // `options.token` 允许部署期用刚取到的 RIT 探测（注册状态的 dshEnv 可能来自更早的签发）。
  const token = typeof options.token === 'string' && options.token.trim()
    ? options.token.trim()
    : registration.dshEnv?.[QMS_MCP_TOKEN_ENV];
  if (!token) return fail(`${QMS_MCP_TOKEN_ENV} is not available for the probe`);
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
  const post = async (body) => fetchImpl(registration.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    ...(controller ? { signal: controller.signal } : {}),
  });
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
export function describeQmsMcpRegistration(registration) {
  if (!registration) return 'qms MCP registration state unavailable';
  if (registration.state === 'registered') {
    return `qms MCP registration enabled: server=${QMS_MCP_SERVER_NAME} url=${registration.url} `
      + `tokenSource=${registration.tokenSource} tools=${registration.publicToolNames.length}`;
  }
  const prefix = registration.state === 'skipped' ? 'qms MCP registration skipped' : 'qms MCP registration disabled';
  return `${prefix}: ${registration.reason ?? 'no reason recorded'}`;
}
