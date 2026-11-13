# Tool Gateway 出站网络与 MCP 白名单（TC-GW-01）

- 状态：PROPOSED（实现与配置说明；**未在真实生产网络验收**）
- 关联任务：TC-GW-01（网关/部署层出站网络与域名白名单；MCP 工具允许/拒绝列表）
- 代码：`governance/src/gateway-policy.ts`、`governance/src/gateway.ts`
- 测试：`governance/test/gateway-policy.test.mjs`、`governance/test/gateway-enforcement.test.mjs`

## 1. 策略默认

**默认拒绝（deny-by-default）**：

- 未在 `egress.allow` 中的域名 → 拒绝；
- 未在 `mcp.allow` 中的 `server:tool` → 拒绝；
- `deny` 规则优先于 `allow`；
- 私网/环回/链路本地/云元数据地址默认强制拒绝（SSRF 防护），除非显式 `allowPrivateNetwork: true`；
- 审计写入失败时 **fail-closed**（返回 503，不放行）。

## 2. 配置方式

### 2.1 策略文件（部署推荐）

```bash
export GATEWAY_POLICY_FILE=/etc/eaagp/gateway-policy.json
```

示例见 [`gateway-policy.example.json`](./gateway-policy.example.json)。**不要直接使用示例域名上生产**；复制后按企业实际出站域名/MCP Server 填写。

```json
{
  "egress": {
    "default": "deny",
    "allow": ["api.example.com", "*.partner.example.com"],
    "deny": ["*.blocked.example"],
    "allowPrivateNetwork": false
  },
  "mcp": {
    "default": "deny",
    "allow": ["github:read_*", "warehouse:query_*"],
    "deny": ["github:delete_*", "*:*.write"]
  }
}
```

### 2.2 环境变量（简易/本地）

```bash
GATEWAY_EGRESS_ALLOW="api.example.com,*.partner.example.com"
GATEWAY_EGRESS_DENY="*.blocked.example"
GATEWAY_MCP_ALLOW="github:read_*,warehouse:query_*"
GATEWAY_MCP_DENY="github:delete_*,*:*.write"
```

策略文件优先于环境变量；两者都为空时全部拒绝。

## 3. 网关调用方式

网关/出站代理在发起外部请求或 MCP 调用前调用：

```bash
# 出站域名
curl -s -X POST http://governance:3000/gateway/egress/check \
  -H 'content-type: application/json' \
  -d '{"url":"https://api.example.com/orders","sessionId":"ses_1","tenantId":"tenant-a"}'

# MCP 工具
curl -s -X POST http://governance:3000/gateway/mcp/check \
  -H 'content-type: application/json' \
  -d '{"server":"github","tool":"read_file","sessionId":"ses_1"}'
```

- 允许：HTTP 200 `{allowed:true, host/server/tool, matchedRule, resolvedIps, pinnedIp, requestId}`；
- 拒绝：HTTP 403 `{error:{code,message,requestId}}`；DNS 拒绝含 `resolvedIps/blockedIp`；
- DNS 错误码：`EGRESS_DNS_PRIVATE_IP_DENIED` / `EGRESS_DNS_RESOLUTION_FAILED`；
- 审计不可用：HTTP 503 `GATEWAY_AUDIT_UNAVAILABLE`（fail-closed）。

每次检查（允许或拒绝）都会写入 `authz_log`：

- `action = gateway.egress` / `gateway.mcp`
- `resource = egress:<host>` / `mcp:<server>:<tool>`
- `allowed = true|false`
- `data_scope` 包含 `requestId/reason/sessionId/tenantId/resolvedIps/pinnedIp`

> 该接口本身受治理面统一鉴权钩子保护；生产必须启用认证（`AUTH_DISABLED=false`）。

## 4. 部署层强制（GW-02）

本仓库已实现网关侧：域名/MCP 策略判定、**DNS 解析后全量 IP 二次校验**、审计、MCP PEP 强制 hook。生产仍必须做网络层强制：

1. 所有对外出站流量经过统一 egress proxy；代理在转发前调用 `/gateway/egress/check`，并使用响应中的 `pinnedIp` 连接（保留 Host/SNI），不得再次解析；
2. 节点/DSH 宿主防火墙默认拒绝出站，仅允许到 egress proxy 的流量（否则可绕过网关直连）；
3. MCP 工具在 PEP `tools/pre-execute` 阶段强制调用 `/gateway/mcp/check`（本仓库已实现，见 §4.2）；
4. 对 DNS 解析失败、混合公网/私网结果、私网/元数据 IP 一律拒绝（`EGRESS_DNS_*`）。

### 4.1 egress proxy 配置样例

- Squid 样例：[`egress-proxy/squid.conf`](./egress-proxy/squid.conf) + [`egress-proxy/allowlist.txt`](./egress-proxy/allowlist.txt)；
- 防火墙建议见 [`egress-proxy/README.md`](./egress-proxy/README.md)；
- 代理必须默认拒绝，只允许 allowlist；不要把 `allowlist.txt` 示例域名直接用于生产。

> **NOT RUN**：真实 Squid/防火墙部署、DNS rebinding 实网攻击、pinnedIp 连接行为、端到端网络验收。上述为部署配置说明，不是已验收的网络沙箱。

### 4.2 MCP 强制接入 hook（已实现）

- `bundles/permission-pep` 在 `tools/pre-execute` 阶段对 `mcp__<server>__<tool>` 强制 POST `/gateway/mcp/check`；
- 配置 `mcpGateway.url` 或 `DSH_MCP_GATEWAY_URL` 即启用；网关不可达/超时/非 2xx/不允许 → **fail-closed**；
- 非 MCP 工具不触发；拒绝原因写 PEP 事件与网关 `authz_log`；
- 原生 MCP 客户端不在本仓库，PEP 作为统一强制点；真实 DSH MCP 端到端未实测（NOT RUN）。

## 5. 已知限制

- 只覆盖经过网关/PEP 的流量；DSH 进程若绕过工具管线直接发起网络连接，仍需宿主防火墙/网络策略兜底。
- `pinnedIp` 需要调用方/代理配合；若调用方忽略并重新解析，仍存在 TOCTOU rebinding 窗口。
- 多 A/AAAA 结果中任一条私网即拒绝；未做 DNS TTL/缓存投毒专项。
- 未配置策略时全部拒绝，需部署时显式提供策略文件。
- 审计复用现有 `authz_log` 表，未新建 Migration；如需独立网关审计表，需另立 Migration/ADR。

## 6. DSH 版本锁定（TC-SEC-03 联动）

锁定版本唯一来源：`governance/config/dsh-version.lock`。

```json
{
  "lockedVersion": "0.2.2-rc.1",
  "upgradePolicy": "EXACT_LOCK",
  "regressionRequired": true,
  "note": "SEC/GW 协同；方案 A（锁 0.2.2-rc.1）已记录于 lock（Human 2026-11-13）；变更需重跑升级回归"
}
```

- 网关接口：`GET /gateway/version-policy`、`POST /gateway/version/check`（body `{version, resourceId?}`）；
- 版本不匹配：HTTP 409 `DSH_VERSION_MISMATCH`，并写 `authz_log`（action=`gateway.dsh-version`）；
- 版本缺失：HTTP 400 `DSH_VERSION_UNKNOWN`；
- 审计失败：HTTP 503 fail-closed。

CI / 本地断言：

```bash
cd governance
npm run test:dsh-version                        # 校验 lock 格式
DSH_VERSION=0.2.2-rc.1 npm run test:dsh-version # 断言实际 runtime 版本
```

> 锁定版本变更时必须同步更新 `governance/config/dsh-version.lock` 与 `node-agent/config.env`/`resident.env`，并重跑升级回归；CI 的 `Assert DSH version lock` 步骤读取新 lock（不硬编码版本），`dsh-version-lock.test.mjs` 会断言 node-agent 配置与 lock 相同。
>
> **当前状态（TC-SEC-03）**：
> - 当前 lock = `0.2.2-rc.1`；`node-agent/config.env`、`resident.env`、默认值已对齐；`dsh --version` 实测 0.2.2-rc.1；
> - 方案 A 由 SEC/GW 协同并记录于 lock（Human 2026-11-13）；
> - 仍需完成/保留证据：SEC 安全基线（TC-SEC-01 禁用 schedule/tool-schedule/webhook + 升级断言）在 0.2.2-rc.1 的复测；未完成前不得把安全基线写成已验证。
> - 锁定变更流程：改 lock + node-agent 配置 → 重跑 `test:dsh-version` 与升级回归 → CI 跟随；禁止隐式漂移。


