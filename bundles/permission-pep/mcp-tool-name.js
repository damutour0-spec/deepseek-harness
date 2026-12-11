// DSH MCP 公共工具名规则 + 治理面 toolAllow 解析（task-78 / P0-7 B2）。
//
// 背景：治理面 `compileDshPackage` 产出的 `toolAllow` 是 Tool AssetVersion 的
// `schema.runtimeToolName`（逻辑名，例如 `erp.query_work_order`）；DSH mcp-client 实际注册的
// 工具名是 `mcp__<server>__<normalized raw>[_<sha256 前 12 位>]`（例如
// `mcp__erp__erp_query_work_order_0a27ca4f842a`）。直接把逻辑名交给 `tools.restrict`
// 会被 DSH 判为「未知全局工具」并抛错（P0-7 E2E-1 B2：restrict-skipped，可见性未收窄）。
//
// 本模块只做两件纯函数的事：
//   1) 与 DSH mcp-client 相同的公共名算法（含 64 字符截断 + 12 位 sha256 规则）；
//   2) 把治理面逻辑名解析为「当前已注册」的 DSH 工具名；解析不到的保持 unresolved，
//      由调用方 fail-closed 处理（绝不静默忽略）。
//
// 算法与 `node-agent/erp-mcp.mjs` 的实现由契约测试
// `node-agent/test/erp-mcp-tool-allow-map.test.mjs` 交叉锁定（5 个 ERP 工具 + 边界输入逐字节一致），
// 任一侧漂移都会让测试失败。

import { createHash } from 'node:crypto';

/** DSH 已注册的 MCP 公共工具名：`mcp__<server>__<tool>`（server 允许 `[A-Za-z0-9_.-]`）。 */
export const MCP_TOOL_NAME_PATTERN = /^mcp__([A-Za-z0-9_.-]+)__(.+)$/;

/** 治理面逻辑 MCP 工具名约定：`<namespace>.<name>`（例如 `erp.query_work_order`、`eaagp.check_kitting`）。 */
export const MCP_LOGICAL_NAME_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_.-]+$/;

export const PUBLIC_NAME_MAX = 64;
export const PUBLIC_NAME_HASH_LENGTH = 12;
const INVALID_PUBLIC_NAME_CHARS = /[^A-Za-z0-9_-]/g;

/** 与 `@deepseek-ai/dsh-mcp-client` 一致的公共工具名算法。 */
export function mcpPublicToolName(serverName, rawName) {
  const server = String(serverName ?? '');
  const raw = String(rawName ?? '');
  const joined = `mcp__${server}__${raw}`;
  const normalized = joined.replace(INVALID_PUBLIC_NAME_CHARS, '_');
  if (normalized === joined && normalized.length <= PUBLIC_NAME_MAX) return normalized;
  const hash = createHash('sha256').update(`${server}\u0000${raw}`).digest('hex').slice(0, PUBLIC_NAME_HASH_LENGTH);
  return `${normalized.slice(0, PUBLIC_NAME_MAX - PUBLIC_NAME_HASH_LENGTH - 1)}_${hash}`;
}

/** 是否为 DSH 已注册的 MCP 公共名（`mcp__<server>__...`）。 */
export function isMcpToolName(name) {
  return MCP_TOOL_NAME_PATTERN.test(String(name ?? ''));
}

/**
 * P1-16：QMS MCP 节点最小权限基线。
 *
 * 治理面 QMS 端点只暴露 1 个只读工具；本基线让 permission-pep 在**任何**岗位配置下都把
 * `mcp__qms__*` 收窄到该工具（可见性 + 调用期 guard），不依赖 `toolAllow` 是否正确下发。
 * 这与 TC-SEC-01 的「禁止触发器硬基线」同口径：节点级 least-privilege，新增 QMS 工具必须
 * 显式更新本常量（fail-closed）。
 */
export const QMS_MCP_SERVER_NAME = 'qms';
export const QMS_LOGICAL_READ_TOOLS = Object.freeze(['qms.search_quality_records']);
export const QMS_MCP_ALLOWED_PUBLIC_TOOL_NAMES = Object.freeze(
  QMS_LOGICAL_READ_TOOLS.map((name) => mcpPublicToolName(QMS_MCP_SERVER_NAME, name)),
);

/** 是否为 QMS MCP 公共名（`mcp__qms__*`）。 */
export function isQmsMcpToolName(name) {
  const text = String(name ?? '');
  return text.startsWith(`mcp__${QMS_MCP_SERVER_NAME}__`);
}

/** 是否为治理面逻辑 MCP 工具名（`<namespace>.<name>`）。原生 DSH 工具名不含 `.`。 */
export function isGovernedMcpToolName(name) {
  return isMcpToolName(name) || MCP_LOGICAL_NAME_PATTERN.test(String(name ?? ''));
}

/** 从已注册工具名中提取 MCP server 名（稳定排序、去重）。 */
export function mcpServerNames(toolNames = []) {
  const servers = new Set();
  for (const name of toolNames ?? []) {
    const match = MCP_TOOL_NAME_PATTERN.exec(String(name ?? ''));
    if (match) servers.add(match[1]);
  }
  return [...servers].sort();
}

/**
 * 把治理面配置的工具名解析为当前已注册的 DSH 工具名。
 *
 * 解析顺序（确定性）：
 *   1) 名字本身就是已注册工具名（原生名或已是公共名）→ 原样保留；
 *   2) 否则按已注册 MCP server（来自 visibleNames，加上 options.serverNames 提示）逐个计算
 *      `mcp__<server>__<normalized raw>`，命中且唯一 → 使用该公共名；
 *   3) 无命中 → unresolved（fail-closed：不进入允许集）；多命中 → ambiguous（同样不进入允许集，
 *      避免把同一逻辑名放宽到多个 server）。
 *
 * @param {string[]} configuredNames 治理面 toolAllow/toolDeny 中的名字（逻辑名或已注册名）
 * @param {string[]} visibleNames 当前 `tools.schemas()` 可见的工具名（DSH 全局注册名）
 * @param {{serverNames?: string[]}} [options]
 * @returns {{resolved: string[], unresolved: string[], ambiguous: {name: string, candidates: string[]}[], mappings: Record<string, string>}}
 */
export function resolveGovernedToolNames(configuredNames = [], visibleNames = [], options = {}) {
  const visible = new Set((visibleNames ?? []).map((name) => String(name ?? '')));
  const servers = new Set([
    ...((options.serverNames ?? []).map((name) => String(name ?? '')).filter(Boolean)),
    ...mcpServerNames([...visible]),
  ]);
  const resolved = [];
  const resolvedSet = new Set();
  const unresolved = [];
  const ambiguous = [];
  const mappings = Object.create(null);
  const seen = new Set();

  for (const raw of configuredNames ?? []) {
    const name = String(raw ?? '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    let target = null;
    if (visible.has(name)) {
      target = name;
    } else {
      const candidates = [];
      for (const server of [...servers].sort()) {
        const candidate = mcpPublicToolName(server, name);
        if (visible.has(candidate)) candidates.push(candidate);
      }
      if (candidates.length === 1) target = candidates[0];
      else if (candidates.length > 1) {
        ambiguous.push({ name, candidates });
        continue;
      }
    }
    if (!target) {
      unresolved.push(name);
      continue;
    }
    mappings[name] = target;
    if (!resolvedSet.has(target)) {
      resolvedSet.add(target);
      resolved.push(target);
    }
  }

  return { resolved, unresolved, ambiguous, mappings };
}
