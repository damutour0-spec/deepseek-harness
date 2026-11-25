# ERP MCP 工具白名单执行插件（`@mfg/erp-mcp-tool-scope`）

P0-7 / task-75：DSH 会话内 ERP MCP 注册的节点侧白名单。

## 为什么需要本插件

DSH 原生 `@deepseek-ai/dsh-mcp-client` 只支持 `serverName` / `transport` / `url` / `headers`
等字段，**没有工具白名单配置**：它会把 MCP server `tools/list` 返回的工具全部注册为
`mcp__<serverName>__<rawName>`。治理面 ERP MCP 端点当前固定暴露 5 个工具，但节点仍需在
Agent 作用域执行 allowlist，避免端点未来新增工具或配置漂移后模型直接看到/调用。

## 行为

- Agent 发布后（包装 `ctx.agents.create`，并兼容 `agent/status`）：
  1. 列出该 Agent 可见的 `mcp__erp__*` 工具；
  2. 不在 `allowedTools` 内的工具通过 `ctx.tools.restrict({ deny })` 从模型可见列表中移除；
  3. 安装 `ctx.tools.guard()`：任何非白名单 `mcp__erp__*` 调用返回拒绝原因（fail-closed）。
- 白名单只限定“可发现/可调用哪些 ERP 工具”，不放宽任何授权：
  - 写工具 `erp.update_work_order_status` 仍由治理面 PDP + 审批兜底；
  - 所有 MCP 调用仍经过 `permission-pep` 的 `/gateway/mcp/check`（GW-02）与节点写门禁。
- 证据走 stderr 带外 `MFG_POLICY_EVENT`（与 permission-pep 同通道），不写 DSH Session 事件：
  - `plugin:mfg/erp-mcp-tool-scope/activated`
  - `plugin:mfg/erp-mcp-tool-scope/decision`
  - `plugin:mfg/erp-mcp-tool-scope/restrict-failed`

## 与 permission-pep 的关系（task-78 / P0-7 B2）

岗位级 `toolAllow`（治理面下发的逻辑名）由 `permission-pep` 映射为 DSH 公共名后收窄可见性并 guard；
本插件是**节点级**纵深防御：即使岗位配置缺失/漂移，节点也只允许这 5 个 ERP 工具。二者都应成立：

- `permission-pep` activation：`toolAllowResolved` = 5 个公共名，`visibleTools` 只含 5 个 `mcp__erp__*`；
- 本插件 activation：`visibleErpTools` = 5，`deniedErpTools = []`（端点未新增工具时）。

公共名规则（含 `.` 归一化与 12 位 sha256 后缀）见
[`docs/contracts/dsh-tool-name-mapping.md`](../../docs/contracts/dsh-tool-name-mapping.md)。

## 配置

```yaml
- id: mfg-erp-mcp-tool-scope
  name: '@mfg/erp-mcp-tool-scope'
  config:
    serverName: erp
    toolAllow:                      # raw MCP 工具名
      - erp.query_work_order
      - erp.query_work_order_materials
      - erp.query_inventory_availability
      - eaagp.check_kitting
      - erp.update_work_order_status
    allowedTools: []                # 可选：节点已推导的公共名；为空时按 toolAllow 本地推导
```

节点 `runtimePatch()` 会自动追加本行（仅当 `ERP_MCP_ENABLED=true` 且 URL/token 配置完整），
`allowedTools` 使用与 DSH mcp-client 一致的 `mcp__erp__<normalized>_<sha256-12>` 名称。
