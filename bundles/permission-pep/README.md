# Permission PEP Bundle（M3-3）

DSH Host 插件：权限执行点（PEP），把治理面 RBAC/ABAC 决策落到实例执行。

## 三层权限模型落点（蓝图 §9.2）

| 层 | DSH 落点 | 本 bundle |
|---|---|---|
| 工具白名单/黑名单 | `ctx.tools.restrict({allow, deny})` | config.toolAllow / toolDeny |
| 写操作硬门禁 | `ctx.tools.guard(execution → 拒绝原因)` | config.guardWrites |
| 审批策略 + 沙箱模式 | `permissionPresets` + `approval.setPolicy` | 会话级应用，不在 bundle apply |

## 下发流程

治理面按「岗位档案 → 权限决策」生成 `config`（toolAllow/toolDeny），经 NATS/配置更新下发；本 bundle 挂于岗位档案的 standing composition，`restrict` 只影响本岗位 agent 的 scope。

## SP1 停止标志（H-12 / TC-RUN-06）

- 配置：`config.stopFlagDir` 或环境变量 `DSH_STOP_FLAG_DIR`（节点默认 `ARTIFACT_ROOT/stopflags`）。
- 文件：`<sessionId>.stop`（sessionId 仅保留 `[A-Za-z0-9._-]`）。
- 行为：每次工具执行前由 `tools.guard` 同步检查；文件存在时**拒绝所有新工具调用**（`STOP_REQUESTED ...`），**不取消在途调用**。标志由节点/取消通道写入，任务结束时删除。

## 节点安全基线（TC-SEC-01）

- `FORBIDDEN_TRIGGER_TOOLS = schedule / tool-schedule / webhook`：进入 `restrict.deny`，模型不可见；`tools.guard` 兜底拒绝。
- 即使 DSH 升级重新带入触发器插件，PEP 仍拒绝。

## MCP 网关强制接入（GW-02）

MCP 工具（命名 `mcp__<server>__<tool>`）在 `tools/pre-execute` 阶段强制调用治理面：

```http
POST <gatewayUrl>/gateway/mcp/check
{"server":"github","tool":"read_file","runtimeToolName":"mcp__github__read_file","sessionId":"..."}
```

- 配置：`config.mcpGateway.url` 或环境变量 `DSH_MCP_GATEWAY_URL`；未配置时回退 `CONTROL_PLANE`，再回退 `http://localhost:3000`。
- 默认强制（`enforce !== false`）；显式 `config.mcpGateway.enforce: false` 才关闭（仅用于不影响非 MCP 环境的灰度）。
- Token：`config.mcpGateway.token` 或 `DSH_MCP_GATEWAY_TOKEN`（Bearer）。
- 超时：`config.mcpGateway.timeoutMs` 或 `DSH_MCP_GATEWAY_TIMEOUT_MS`（默认 2000ms）。
- **fail-closed**：网关不可达、超时、非 2xx、`allowed !== true` 都拒绝该 MCP 工具调用；拒绝原因写入 PEP 事件。
- 非 MCP 工具不触发网关网络调用。
- 说明：原生 MCP 客户端不在本仓库；PEP 是所有 DSH 工具调用的统一强制点，因此以 `tools/pre-execute` 作为强制接入 hook。

## 工具白名单与 DSH 工具名映射（task-78 / P0-7 B2）

治理面下发的 `config.toolAllow` 是 Tool AssetVersion 的**逻辑名**（`schema.runtimeToolName`，例如
`erp.query_work_order`），而 DSH mcp-client 注册的 MCP 工具名是
`mcp__<server>__<normalized raw>[_<sha256-12>]`（例如 `mcp__erp__erp_query_work_order_0a27ca4f842a`）。
本插件在 activation 时先映射再限制，避免把逻辑名直接交给 `tools.restrict()` 触发「未知全局工具」错误
（旧行为：`restrict-skipped`、可见性未收窄）。

- 映射：`mcp-tool-name.js` 内的公共名算法（与 `node-agent/erp-mcp.mjs` 由契约测试交叉锁定）；
  已注册名原样保留；否则按已注册 MCP server 反查公共名；无命中 → `unresolved`（fail-closed），
  多命中 → `ambiguous`（同样不进入允许集）。
- **纯 MCP `toolAllow`（如 5 个 ERP 工具）**：不使用 `restrict.allow`（allow 掩码会连 `read`/`write`
  等基础工具一起隐藏），改用 `restrict({deny:[未授权的 mcp__*]})` + 调用期 `tools.guard` 动态拒绝；
  基础工具保持可见，写工具仍由 `guardWrites`/PDP 兜底。
- **含原生名**（如 `read`）：保持既有 `restrict({allow})` 语义。
- 空 `toolAllow`：不做 MCP 收窄（节点 `@mfg/erp-mcp-tool-scope` 仍独立执行 5 工具 allowlist）。
- 未映射名字不再静默：产生 `toolallow-unresolved` 事件（`failClosed:true`）；`restrict` 失败产生
  `restrict-failed`/`restrict-not-needed`，不再用 `restrict-skipped` 掩盖真实收窄失败。
- 证据（stderr `MFG_POLICY_EVENT`，节点持久化）：`activated.data.toolAllowResolved` /
  `toolAllowUnresolved` / `toolAllowAmbiguous` / `toolAllowMappings` / `toolAllowMode` /
  `restrictApplied` / `restrictFilter` / `visibleTools`。

契约：[`docs/contracts/dsh-tool-name-mapping.md`](../../docs/contracts/dsh-tool-name-mapping.md)。

## 结构

- `index.js` — `apply(ctx, config)`：restrict + guard（写门禁 + 触发器）+ MCP 网关强制 hook
- `mcp-tool-name.js` — DSH MCP 公共名算法 + `toolAllow` 逻辑名解析（纯函数）+ QMS 节点基线常量
- `mcp-gateway-guard.js` — MCP `tools/pre-execute` 网关检查实现
- `cordis.patch.yml` — 配置 toolAllow/toolDeny/guardWrites

## QMS 节点最小权限基线（P1-16）

治理面 QMS MCP 端点只暴露 1 个只读工具，因此本插件对 `mcp__qms__*` 增加一条**与岗位配置无关**的
硬基线（与 TC-SEC-01 的禁止触发器同口径）：

- 允许集：`QMS_MCP_ALLOWED_PUBLIC_TOOL_NAMES = ["mcp__qms__qms_search_quality_records_1fd2ccbc2400"]`
  （逻辑名 `qms.search_quality_records`）；
- 可见性：其他已注册 `mcp__qms__*` 进入 `restrict.deny`（**即使 `toolAllow` 为空**）；
- 调用期：`tools.guard` 返回 `policy=qmsToolBaseline` 拒绝原因（fail-closed）；
- 证据：仅在会话真的注册了 `mcp__qms__*` 时输出 `activated.data.qmsMcpBaseline`
  （`serverName`/`allowedTools`/`visibleTools`/`deniedTools`），未启用 QMS 的节点事件逐字节不变；
- 节点侧 `@mfg/qms-mcp-tool-scope` 再按同一白名单收窄/guard 一次（纵深防御）；
- 新增 QMS 工具必须显式更新 `QMS_LOGICAL_READ_TOOLS` 常量，否则默认不可用。

契约：[`docs/contracts/dsh-tool-name-mapping.md`](../../docs/contracts/dsh-tool-name-mapping.md) §3.4。

## 测试

```powershell
cd node-agent
node --test test/erp-mcp-tool-allow-map.test.mjs   # 5 个 ERP 工具映射/最小权限
node --test test/qms-mcp-tool-allow-map.test.mjs   # P1-16 QMS 单工具基线
```
