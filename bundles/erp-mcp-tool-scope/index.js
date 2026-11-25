// ERP MCP 工具白名单执行插件（P0-7 / task-75）。
//
// 背景：DSH 原生 `@deepseek-ai/dsh-mcp-client` 没有工具白名单配置字段，只按 server 全量
// 注册 `tools/list` 返回的工具。节点用本插件把「只允许 5 个 ERP 工具」落到 Agent 作用域：
//   1) 可见性：`ctx.tools.restrict({ deny: [...非白名单 mcp__erp__*] })`；
//   2) 调用期：`ctx.tools.guard()` 对任何非白名单 `mcp__erp__*` 调用返回拒绝原因（fail-closed）。
// 白名单工具本身不放宽任何授权：写工具仍由治理面 PDP/审批与本仓库 permission-pep
// 的 `/gateway/mcp/check` 兜底。
//
// 证据：与 permission-pep 相同，通过 stderr 带外 `MFG_POLICY_EVENT` 输出，不写 DSH Session 日志。
import { createHash } from 'node:crypto';

export const inject = ['agents'];

const DEFAULT_SERVER_NAME = 'erp';
const TRIGGER_EVIDENCE_PREFIX = 'MFG_POLICY_EVENT ';

export const ERP_TOOL_ALLOWLIST = Object.freeze([
  'erp.query_work_order',
  'erp.query_work_order_materials',
  'erp.query_inventory_availability',
  'eaagp.check_kitting',
  'erp.update_work_order_status',
]);

const PUBLIC_NAME_MAX = 64;
const PUBLIC_NAME_HASH_LENGTH = 12;
const INVALID_PUBLIC_NAME_CHARS = /[^A-Za-z0-9_-]/g;

/** 与 DSH mcp-client 完全一致的公共工具名算法（本地推导 toolAllow → allowedTools）。 */
export function mcpPublicToolName(serverName, rawName) {
  const server = String(serverName ?? '');
  const raw = String(rawName ?? '');
  const joined = `mcp__${server}__${raw}`;
  const normalized = joined.replace(INVALID_PUBLIC_NAME_CHARS, '_');
  if (normalized === joined && normalized.length <= PUBLIC_NAME_MAX) return normalized;
  const hash = createHash('sha256').update(`${server}\u0000${raw}`).digest('hex').slice(0, PUBLIC_NAME_HASH_LENGTH);
  return `${normalized.slice(0, PUBLIC_NAME_MAX - PUBLIC_NAME_HASH_LENGTH - 1)}_${hash}`;
}

/**
 * @param {object} config
 * @param {string} [config.serverName]
 * @param {string[]} [config.toolAllow] raw MCP 工具名
 * @param {string[]} [config.allowedTools] 已推导的公共工具名（优先）
 * @param {(event: object) => void} [config.recordWriter]
 */
export function apply(ctx, config = {}) {
  const serverName = typeof config.serverName === 'string' && config.serverName.trim()
    ? config.serverName.trim()
    : DEFAULT_SERVER_NAME;
  const prefix = `mcp__${serverName}__`;
  const allowed = new Set(
    Array.isArray(config.allowedTools) && config.allowedTools.length > 0
      ? config.allowedTools.map(String)
      : (Array.isArray(config.toolAllow) ? config.toolAllow : ERP_TOOL_ALLOWLIST)
        .map((name) => mcpPublicToolName(serverName, name)),
  );
  const installed = new WeakSet();

  const emit = (session, kind, data) => {
    const event = {
      sessionId: session?.id ?? null,
      type: `plugin:mfg/erp-mcp-tool-scope/${kind}`,
      data,
    };
    if (typeof config.recordWriter === 'function') {
      try { config.recordWriter(event); } catch { /* 证据写入失败不改变门禁 */ }
      return event;
    }
    try { console.error(TRIGGER_EVIDENCE_PREFIX + JSON.stringify(event)); } catch { /* 同上 */ }
    return event;
  };

  const install = (agent) => {
    if (!agent || installed.has(agent)) return;
    const tools = agent.ctx?.tools;
    if (!tools || typeof tools.guard !== 'function') return;
    installed.add(agent);

    const visible = typeof tools.schemas === 'function'
      ? tools.schemas(agent).map((schema) => String(schema?.name ?? '')).filter((name) => name.startsWith(prefix))
      : [];
    const denied = visible.filter((name) => !allowed.has(name));
    if (denied.length > 0 && typeof tools.restrict === 'function') {
      try {
        tools.restrict({ deny: denied });
      } catch (error) {
        emit(agent.session, 'restrict-failed', {
          reason: error instanceof Error ? error.message : String(error), denied,
        });
      }
    }

    tools.guard((execution) => {
      const name = String(execution?.name ?? '');
      if (!name.startsWith(prefix)) return undefined;
      if (allowed.has(name)) return undefined;
      const reason = `ERP MCP tool "${name}" is not in the node allowlist (${serverName})`;
      emit(agent.session, 'decision', { decision: 'deny', policy: 'erpMcpToolAllowlist', tool: name, reason });
      return reason;
    });

    emit(agent.session, 'activated', {
      serverName,
      toolAllow: [...ERP_TOOL_ALLOWLIST],
      allowedTools: [...allowed],
      visibleErpTools: visible,
      deniedErpTools: denied,
    });
  };

  // 与 sdk-preset-binding 相同的宿主接入点：包装 agents.create，在 Agent 发布后安装策略。
  // 本行在 artifact patch 之后追加，因此会包住 sdk-preset-binding 的 create（preset 已绑定）。
  const originalCreate = typeof ctx?.agents?.create === 'function' ? ctx.agents.create : null;
  if (originalCreate) {
    ctx.agents.create = async function wrappedCreate(...args) {
      const handle = await Reflect.apply(originalCreate, this, args);
      try { install(handle?.agent); } catch { /* 策略安装失败不得让 Agent 创建失败 */ }
      return handle;
    };
  }
  const offStatus = typeof ctx?.on === 'function'
    ? ctx.on('agent/status', ({ agent } = {}) => {
      try { install(agent); } catch { /* 同上 */ }
    })
    : () => {};

  return () => {
    if (originalCreate) ctx.agents.create = originalCreate;
    try { offStatus(); } catch { /* 已释放 */ }
  };
}
