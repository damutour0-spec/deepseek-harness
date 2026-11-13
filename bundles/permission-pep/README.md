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

## 结构

- `index.js` — `apply(ctx, config)`：restrict + guard（写门禁 + SP1 + 触发器）+ MCP 网关强制 hook
- `mcp-gateway-guard.js` — MCP `tools/pre-execute` 网关检查实现
- `cordis.patch.yml` — 配置 toolAllow/toolDeny/guardWrites
