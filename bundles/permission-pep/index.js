// 权限执行点（PEP）bundle（M3-3）
// 把治理面 RBAC/ABAC 决策落到 DSH 执行：
//   - tools.restrict：工具白名单/黑名单（config.toolAllow / toolDeny，由治理面按岗位下发生成）
//   - tools.guard：写操作硬门禁（guard 返回原因即拒绝执行）
//   - SP1 停止标志（H-12 / TC-RUN-06）：每次工具调用前检查本任务停止标志；存在则拒绝所有新调用。
// 审批策略（'ask'/'never'）与沙箱模式由 permissionPresets + approval.setPolicy 在会话级应用（见 README）。
// preset 声明阶段没有可注入的 Agent 工具作用域；绑定后再通过 agent.ctx.tools 安装策略。
// 外部插件不得写未知 SessionEvent；策略证据走 stderr 带外通道，由节点持久化到 TaskRun。
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createMcpGatewayGuard } from './mcp-gateway-guard.js';
import {
  QMS_MCP_ALLOWED_PUBLIC_TOOL_NAMES,
  QMS_MCP_SERVER_NAME,
  isGovernedMcpToolName,
  isMcpToolName,
  isQmsMcpToolName,
  resolveGovernedToolNames,
} from './mcp-tool-name.js';

export const POLICY_EVENT_PREFIX = 'MFG_POLICY_EVENT ';
export function emitPolicyRecord(session, kind, data, recordWriter) {
  const event = { sessionId: session?.id ?? null, type: `plugin:mfg/permission-pep/${kind}`, data };
  if (typeof recordWriter === 'function') recordWriter(event);
  else console.error(POLICY_EVENT_PREFIX + JSON.stringify(event));
  return event;
}

export const inject = [];

// TC-SEC-01：DSH 自带触发能力不得在节点暴露。即使 DSH 升级重新带入 schedule /
// tool-schedule 插件，或无同名插件包的 webhook 工具，也必须由本地 PEP 兜底拒绝。
export const FORBIDDEN_TRIGGER_TOOLS = ['schedule', 'tool-schedule', 'webhook'];
export function isForbiddenTriggerTool(name) {
  return FORBIDDEN_TRIGGER_TOOLS.includes(String(name ?? ''));
}

// DSH 内置文件工具使用精确名称 write/edit；shell 与 run_code 可绕过文件门禁，
// 因此在写保护模式下整体拒绝。其它 MCP 写工具继续兼容动词命名约定。
export function isWriteTool(name) {
  return ['write', 'edit', 'str_replace_editor', 'pwsh', 'bash', 'run_code'].includes(name)
    || /^(write|update|delete|create|execute|deploy|edit|apply|mkdir)(_|$)/.test(name)
    || /_(write|delete|edit)$/.test(name);
}

/**
 * tools.restrict 会拒绝「未知的全局工具名」并向插件抛错。禁止触发器里的 schedule /
 * tool-schedule / webhook 在部分 DSH 版本并不存在；限制一个不存在的工具是空操作，
 * 而执行期 tools.guard 仍会按 isForbiddenTriggerTool 拒绝同名调用。
 * 因此先按原样 restrict；运行时若缺少这些名称，剔除未知触发器名后重试；
 * 剔除后若已没有需要限制的内容，则记录 restrict-not-needed（不是静默 skip，也不再触发告警式
 * restrict-skipped）——绝不因「禁止一个不存在的工具」让 PEP 安装失败。
 * 真正的可见性失败（仍有 allow/deny 名称被 DSH 拒绝）记录 restrict-failed；
 * MCP 可见性/调用仍由 toolAllow 解析与 guard 兜底（fail-closed）。
 * @returns {{applied: boolean, filter: object|null}}
 */
function restrictSafely(tools, filter, emit) {
  if (!filter?.allow && !filter?.deny) return { applied: false, filter: null };
  try {
    tools.restrict(filter);
    return { applied: true, filter };
  } catch (firstError) {
    const dropped = (filter.deny ?? []).filter(isForbiddenTriggerTool);
    const narrowed = { ...filter };
    if (filter.deny) {
      const remainingDeny = filter.deny.filter((name) => !isForbiddenTriggerTool(name));
      if (remainingDeny.length) narrowed.deny = remainingDeny;
      else delete narrowed.deny;
    }
    if (narrowed.allow || narrowed.deny) {
      try {
        tools.restrict(narrowed);
        emit('restrict-narrowed', {
          dropped,
          reason: firstError?.message ?? String(firstError),
          note: 'unknown forbidden trigger names were dropped; execution guard still enforces them',
        });
        return { applied: true, filter: narrowed };
      } catch (retryError) {
        emit('restrict-failed', {
          reason: retryError?.message ?? String(retryError),
          filter: narrowed,
          note: 'execution guards still deny write tools and MCP tools outside toolAllow',
        });
        return { applied: false, filter: narrowed };
      }
    }
    emit('restrict-not-needed', {
      dropped,
      reason: firstError?.message ?? String(firstError),
      note: 'only unregistered forbidden trigger tools needed denying; execution guard still enforces them',
    });
    return { applied: false, filter: null };
  }
}

export function apply(ctx, config) {
  const activatedAgents = new WeakSet();
  const disposers = [];
  const stopFlagDir = config?.stopFlagDir || process.env.DSH_STOP_FLAG_DIR || null;
  const mcpGateway = config?.mcpGateway ?? {};
  const configuredGatewayUrl = mcpGateway.url
    || process.env.DSH_MCP_GATEWAY_URL
    || process.env.CONTROL_PLANE
    || 'http://localhost:3000';
  // 去掉可能存在的 /api/v1 后缀；网关检查端点稳定为 /gateway/mcp/check。
  const mcpGatewayUrl = String(configuredGatewayUrl).replace(/\/api\/v1\/?$/, '').replace(/\/+$/, '');
  // GW-02 默认强制；显式 enforce:false 才关闭（灰度/非 MCP 环境）。
  const enforceMcpGateway = mcpGateway.enforce !== false;
  const stopFlagFor = (sessionId) => {
    if (!stopFlagDir || !sessionId) return null;
    // sessionId 由节点生成（run.evt.* / run.ses.* / SDK session id），仅作文件名，不含路径分隔符。
    return join(stopFlagDir, `${String(sessionId).replace(/[^A-Za-z0-9._-]/g, '_')}.stop`);
  };
  const activateAgent = (agent) => {
    if (!agent || activatedAgents.has(agent)) return;
    const tools = agent.ctx?.tools;
    if (!tools) throw new Error('permission-pep requires agent-scoped tools');

    // 所有限制在 Agent 发布后立即安装，早于首个模型轮次和任何工具调用。
    const visibleNames = typeof tools.schemas === 'function'
      ? tools.schemas(agent).map((schema) => String(schema?.name ?? '')).filter(Boolean)
      : [];
    const configuredAllow = Array.isArray(config?.toolAllow)
      ? config.toolAllow.map((name) => String(name)).filter(Boolean)
      : [];
    const configuredDeny = Array.isArray(config?.toolDeny)
      ? config.toolDeny.map((name) => String(name)).filter(Boolean)
      : [];
    // task-78：治理面 toolAllow 是逻辑 runtimeToolName（`erp.query_work_order`），DSH 实际注册名是
    // `mcp__erp__erp_query_work_order_0a27ca4f842a`。先映射为已注册名；映射不到的名字进入
    // unresolved 并 fail-closed（不再静默 skip，见下方 toolallow-unresolved 事件与调用期 guard）。
    const allowResolution = resolveGovernedToolNames(configuredAllow, visibleNames);
    // 禁止触发器由常量兜底，不参与解析（它们通常未注册，避免误报 tooldeny-unresolved）。
    const denyResolution = resolveGovernedToolNames(
      configuredDeny.filter((name) => !isForbiddenTriggerTool(name)),
      visibleNames,
    );
    const mcpAllowed = new Set(allowResolution.resolved.filter(isMcpToolName));
    const hasMcpAllow = configuredAllow.some(isGovernedMcpToolName);
    const hasNativeAllow = configuredAllow.some((name) => !isGovernedMcpToolName(name));
    // 纯 MCP 授权（例如岗位只声明 5 个 ERP 工具）不能用 restrict.allow：DSH 的 allow 掩码会把
    // read/write 等基础工具一起隐藏（P0-7 需要 read 读取 Ontology）。因此对 MCP 工具改用 deny 收窄：
    // 隐藏所有未授权的 `mcp__*`，基础工具保持可用；调用期再由 toolAllow guard 做动态 fail-closed。
    const visibleMcp = visibleNames.filter(isMcpToolName);
    // P1-16：QMS 节点最小权限基线 —— 只允许唯一只读工具；其余 `mcp__qms__*` 无论岗位配置
    // 如何都不可见、不可调用（新增 QMS 工具必须显式更新常量，fail-closed）。
    const qmsBaselineAllowed = new Set([...QMS_MCP_ALLOWED_PUBLIC_TOOL_NAMES]);
    const visibleQms = visibleNames.filter(isQmsMcpToolName);
    const qmsBaselineDenied = visibleQms.filter((name) => !qmsBaselineAllowed.has(name));
    const deniedMcp = (configuredAllow.length > 0 && !hasNativeAllow)
      ? visibleMcp.filter((name) => !mcpAllowed.has(name))
      : [];
    const filter = {};
    if (hasNativeAllow) filter.allow = allowResolution.resolved;
    // 禁止触发器同时进入 restrict.deny：不仅 guard 拒绝，模型侧的可见工具列表也不暴露。
    const effectiveDeny = [...new Set([
      ...denyResolution.resolved,
      ...FORBIDDEN_TRIGGER_TOOLS,
      ...qmsBaselineDenied,
      ...deniedMcp,
    ])];
    if (effectiveDeny.length) filter.deny = effectiveDeny;
    const restriction = restrictSafely(tools, filter, (kind, data) =>
      emitPolicyRecord(agent.session, kind, data, config?.recordWriter));
    if (allowResolution.unresolved.length > 0 || allowResolution.ambiguous.length > 0) {
      emitPolicyRecord(agent.session, 'toolallow-unresolved', {
        presetId: config?.presetId ?? null,
        unresolved: allowResolution.unresolved,
        ambiguous: allowResolution.ambiguous,
        resolved: allowResolution.resolved,
        failClosed: true,
        note: 'unresolved logical tool names are excluded from the allow set; MCP tools outside it stay hidden and are denied by the toolAllow guard',
      }, config?.recordWriter);
    }
    if (denyResolution.unresolved.length > 0) {
      emitPolicyRecord(agent.session, 'tooldeny-unresolved', {
        presetId: config?.presetId ?? null,
        unresolved: denyResolution.unresolved,
        failClosed: true,
        note: 'unresolved toolDeny names cannot enter a DSH restrict filter; execution guards (guardWrites/MCP gateway/PDP) still apply',
      }, config?.recordWriter);
    }
    const guardWrites = config?.guardWrites !== false;
    // 禁止触发器是节点级硬约束：无论 guardWrites 配置如何都必须安装。
    tools.guard((execution) => {
        const name = execution.name ?? '';
        const sessionId = execution.agent?.session?.id ?? execution.session?.id;
        // SP1：停止标志优先于写门禁；只拒绝新调用，不取消在途调用。
        const stopFlag = stopFlagFor(sessionId);
        if (stopFlag && existsSync(stopFlag)) {
          const reason = `stop requested (SP1); new tool calls are rejected while in-flight calls finish`;
          try {
            emitPolicyRecord(execution.agent?.session, 'decision', {
              decision: 'deny', policy: 'sp1StopFlag', tool: name, sessionId, stopFlag, reason,
            }, config?.recordWriter);
          } catch {
            // 自定义事件不支持时保持拒绝行为。
          }
          return reason;
        }
        if (isForbiddenTriggerTool(name)) {
          const reason = `trigger tool "${name}" blocked by node security baseline (schedule/webhook disabled)`;
          try {
            emitPolicyRecord(execution.agent?.session, 'decision', {
              decision: 'deny', policy: 'forbiddenTrigger', tool: name, reason,
            }, config?.recordWriter);
          } catch {}
          return reason;
        }
        // task-78：调用期 MCP 最小权限。可见性收窄在注册晚于激活等场景可能不完整，
        // 这里对任何不在本次解析允许集内的 `mcp__*` 一律拒绝（fail-closed）。
        // P1-16：QMS 白名单基线优先于岗位配置（least privilege，不受 toolAllow 漂移影响）。
        if (isQmsMcpToolName(name) && !qmsBaselineAllowed.has(name)) {
          const reason = `QMS MCP tool "${name}" is not in the node baseline allowlist (${QMS_MCP_SERVER_NAME}; read-only qms.search_quality_records only)`;
          try {
            emitPolicyRecord(execution.agent?.session, 'decision', {
              decision: 'deny', policy: 'qmsToolBaseline', tool: name, reason,
            }, config?.recordWriter);
          } catch {}
          return reason;
        }
        if (hasMcpAllow && isMcpToolName(name) && !mcpAllowed.has(name)) {
          const reason = `MCP tool "${name}" is not in the role toolAllow (${config?.presetId ?? 'unknown preset'})`;
          try {
            emitPolicyRecord(execution.agent?.session, 'decision', {
              decision: 'deny', policy: 'toolAllow', tool: name, reason,
            }, config?.recordWriter);
          } catch {}
          return reason;
        }
        if (!guardWrites) return undefined;
        if (!isWriteTool(name)) return undefined;
        const reason = `write tool "${name}" blocked by policy (requires approval)`;
        try {
          emitPolicyRecord(execution.agent?.session, 'decision', {
            decision: 'deny', policy: 'guardWrites', tool: name, reason,
          }, config?.recordWriter);
        } catch {
          // 工具管线的原始拒绝原因仍是主证据；自定义事件不支持时不改变门禁行为。
        }
        return reason;
    });

    // GW-02：MCP 工具强制调用治理面 /gateway/mcp/check；失败/超时/拒绝一律 fail-closed。
    // 非 MCP 工具不触发网络调用。原生 MCP 客户端不可改，这里以 PEP pre-execute 作为统一强制点。
    if (enforceMcpGateway) {
      disposers.push(agent.ctx.on('tools/pre-execute', createMcpGatewayGuard({
        gatewayUrl: mcpGatewayUrl,
        token: mcpGateway.token || process.env.DSH_MCP_GATEWAY_TOKEN || null,
        timeoutMs: Number(mcpGateway.timeoutMs ?? process.env.DSH_MCP_GATEWAY_TIMEOUT_MS ?? 2000),
        fetchImpl: mcpGateway.fetchImpl,
        emit: (data) => emitPolicyRecord(agent.session, 'decision', data, config?.recordWriter),
      })));
    }

    const visibleTools = tools.schemas(agent)
      .map((schema) => schema.name)
      .filter((name) => !isForbiddenTriggerTool(name))
      .sort();
    emitPolicyRecord(agent.session, 'activated', {
      presetId: config?.presetId ?? null,
      toolAllow: config?.toolAllow ?? [],
      // task-78：逻辑名 → DSH 注册名的解析证据（治理/QA 用 activation.toolAllowResolved 断言）。
      toolAllowResolved: allowResolution.resolved,
      toolAllowUnresolved: allowResolution.unresolved,
      toolAllowAmbiguous: allowResolution.ambiguous,
      toolAllowMappings: { ...allowResolution.mappings },
      toolAllowMode: hasNativeAllow ? 'allow-mask' : (hasMcpAllow ? 'mcp-narrowing' : 'none'),
      restrictApplied: restriction.applied,
      restrictFilter: restriction.filter,
      toolDeny: [...new Set([...configuredDeny, ...FORBIDDEN_TRIGGER_TOOLS])],
      toolDenyResolved: denyResolution.resolved,
      // P1-16：QMS 节点最小权限基线证据。仅在本次会话**真的注册了** QMS MCP 工具时输出，
      // 保证未启用 QMS 的节点 activation 事件逐字节不变（基线执行仍始终生效）。
      ...(visibleQms.length > 0 ? {
        qmsMcpBaseline: {
          serverName: QMS_MCP_SERVER_NAME,
          allowedTools: [...QMS_MCP_ALLOWED_PUBLIC_TOOL_NAMES],
          visibleTools: visibleQms,
          deniedTools: qmsBaselineDenied,
        },
      } : {}),
      guardWrites: config?.guardWrites !== false,
      mcpGatewayEnforcement: enforceMcpGateway,
      visibleTools,
    }, config?.recordWriter);
    activatedAgents.add(agent);
  };
  disposers.push(ctx.on('sdk-preset/bound', (agent, presetId) => {
    if (presetId === config?.presetId) activateAgent(agent);
  }));
  disposers.push(ctx.on('agent/status', ({ agent }) => activateAgent(agent)));
  // 兼容会主动选择 preset 的宿主：最迟在首次状态变化时安装同一套策略；
  // agent/status 可能先于 preset 绑定触发，activatedAgents 保证只安装一次。
  return () => {
    for (const d of disposers) d();
  };
}
