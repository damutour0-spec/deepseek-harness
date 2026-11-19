# TC-GW-02 证据（egress 网络强制 / DNS rebinding 二次校验 / MCP 强制接入）

- 日期：2026-11-13
- 任务：TC-GW-02（验收 #6 “无证据” → 实现 + 证据）
- 状态：**SUBMITTED_FOR_REVIEW**；未 commit/push；未声称真实网络/QA/Human 验收通过
- 关联：TC-GW-01（策略判定/审计）、TC-SEC-01（MCP/PEP 基线）、QA `decisions/acceptance-2026-11-13.md` #6

## 1. 交付内容

### 1.1 DNS 解析后 IP 二次校验（已实现）

- 代码：`governance/src/gateway-policy.ts` 新增 `evaluateEgressWithDns()`、`DnsLookupFn`、`defaultDnsLookup`。
- 行为：
  1. 先做域名 allow/deny、字面量私网/元数据拒绝；
  2. 仅当策略允许且目标是域名时，`dns.lookup(host, {all:true, verbatim:true})` 解析全部 A/AAAA；
  3. 任一结果为私网/回环/链路本地/云元数据 → **拒绝** `EGRESS_DNS_PRIVATE_IP_DENIED`（混合公网+私网也拒绝）；
  4. 解析失败/无结果 → **拒绝** `EGRESS_DNS_RESOLUTION_FAILED`；
  5. 成功返回 `resolvedIps` 与 `pinnedIp`；调用方/代理必须连接 `pinnedIp`（保留 Host/SNI），不得重新解析。
- 路由：`POST /gateway/egress/check` 改为异步 DNS 校验；审计 `data_scope` 记录 `resolvedIps/pinnedIp/blockedIp`。
- 私网判定同时覆盖 QA P3 残留：`::127.0.0.1` 经 WHATWG 归一化为 `::7f00:1`（IPv4-compatible），现按 IPv4 回环拒绝（`ipv4CompatibleToIpv4`）。

### 1.2 egress proxy / 防火墙部署配置（配置说明，未实跑）

- `deploy/egress-proxy/squid.conf`：Squid 默认拒绝，仅 allowlist 域名可出站；禁止非 443 CONNECT/非安全端口；不缓存。
- `deploy/egress-proxy/allowlist.txt`：示例白名单（占位域名，禁止直接上生产）。
- `deploy/egress-proxy/README.md`：Squid 启动、宿主防火墙默认拒绝、只允许到代理、DNS 二次校验与 pinnedIp 要求。
- 文档：`deploy/README-gateway-policy.md` §4 已更新为 GW-02 说明。

> **NOT RUN**：真实 Squid/防火墙部署、网络隔离、pinnedIp 连接行为、真实 DNS rebinding 攻击与端到端网络验收。上述是部署层配置与说明，不是已验收的网络沙箱。

### 1.3 MCP 强制调用 `/gateway/mcp/check`（已实现）

- 新增 `bundles/permission-pep/mcp-gateway-guard.js`：
  - `parseMcpToolName()` 识别 `mcp__<server>__<tool>`；
  - `createMcpGatewayGuard()` 在 `tools/pre-execute` 阶段强制 POST `/gateway/mcp/check`；
  - 网关不可达/超时/非 2xx/`allowed !== true` → **fail-closed 拒绝**；
  - 非 MCP 工具不触发网络调用；拒绝/允许写 PEP 事件。
- `bundles/permission-pep/index.js`：
  - 对每个 agent 注册 `tools/pre-execute` hook；
  - 默认强制（`mcpGateway.enforce !== false`）；URL 优先 `mcpGateway.url` → `DSH_MCP_GATEWAY_URL` → `CONTROL_PLANE` → `http://localhost:3000`；
  - `mcpGateway.enforce:false` 可灰度关闭；token/timeout 支持配置；
  - `activated` 事件增加 `mcpGatewayEnforcement`。
- 部署示例：`bundles/preset-pmc-planning/cordis.patch.yml` 增加 `mcpGateway.url/enforce`；`bundles/permission-pep/README.md` 增加配置/失败语义说明。

> 原生 MCP 客户端不在本仓库；PEP 是所有 DSH 工具调用的统一强制点，因此以 `tools/pre-execute` 作为强制接入 hook。**真实 DSH MCP 客户端端到端 NOT RUN**（unit 级已验）。

## 2. 变更文件

| 文件 | 变更 |
|---|---|
| `governance/src/gateway-policy.ts` | DNS 二次校验、pinnedIp、IPv4-compatible 私网判定 |
| `governance/src/gateway.ts` | `/gateway/egress/check` 异步 DNS 校验 + 审计字段 |
| `governance/test/gateway-enforcement.test.mjs` | DNS 私网/混合/失败/mapped/公网字面量测试 |
| `governance/test/gateway-policy.test.mjs` | IPv4-compatible P3 回归 |
| `bundles/permission-pep/mcp-gateway-guard.js` | MCP 强制检查 hook（新增） |
| `bundles/permission-pep/index.js` | 注册 `tools/pre-execute` hook + 配置 |
| `bundles/permission-pep/package.json` | files 增加新模块 |
| `bundles/permission-pep/README.md` | MCP 配置/失败语义 |
| `bundles/preset-pmc-planning/cordis.patch.yml` | mcpGateway 部署示例 |
| `node-agent/test/mcp-gateway-guard.test.mjs` | MCP hook 7 项测试（新增） |
| `node-agent/test/artifact-contract.test.mjs` | 适配 activation 事件新字段 |
| `deploy/egress-proxy/*` | Squid/allowlist/防火墙部署说明（新增） |
| `deploy/README-gateway-policy.md` | GW-02 说明/NOT RUN |

## 3. 验证（实际执行）

环境：Windows 11 / Node v24.19.0（`C:\Program Files\nodejs\node.exe`）。

### 3.1 governance

```powershell
cd governance
& 'C:\Program Files\nodejs\node.exe' node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
# exit 0

& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/gateway-policy.test.mjs test/gateway-enforcement.test.mjs test/dsh-version-lock.test.mjs
# tests 25 / pass 25 / fail 0
```

GW-02 新增覆盖：
- DNS 解析到 `169.254.169.254` → 403 `EGRESS_DNS_PRIVATE_IP_DENIED` + 审计 allowed=false；
- 公网+私网混合 → 403（fail-closed）；
- DNS 应答为 `::ffff:a9fe:a9fe` → 403；
- DNS 解析异常 → 403 `EGRESS_DNS_RESOLUTION_FAILED`；
- 公网 IP 字面量不触发 DNS，返回 `pinnedIp`；
- `::127.0.0.1`（归一化 `::7f00:1`）在 allow-all 下仍拒绝。

### 3.2 node-agent / bundle

```powershell
cd node-agent
& 'C:\Program Files\nodejs\node.exe' --test test/*.test.mjs
# tests 45 / pass 45 / fail 0
```

MCP hook 覆盖：
- 非 MCP 不调用网关；
- 允许 → 网关收到 server/tool/runtimeToolName/sessionId + Bearer，调用放行；
- 403 → deny + PEP 事件；
- 网关不可达 → fail-closed；
- 未配置 URL（enforce）→ deny；
- permission-pep 真实注册 `tools/pre-execute` 并默认启用。

## 4. NOT RUN

- 真实 Squid/防火墙部署、网络隔离与绕过验证（配置说明 only）。
- 真实 DNS rebinding 攻击、DNS 缓存投毒、多记录轮换；测试使用注入 resolver。
- 真实 DSH MCP 客户端端到端（PEP hook unit 通过；无真实 MCP server/DSH 会话）。
- 代理实际按 `pinnedIp` 连接的行为（当前只返回字段与文档要求）。
- 真实 PostgreSQL 写 `authz_log`（路由测试用 fake pool）。
- 全量 governance `npm test`（本轮只跑 GW 相关文件；QA 可复跑）。
- QA 复验 / Human 验收。

## 5. 风险与限制

- `pinnedIp` 需调用方/代理遵守；忽略则仍存在 check→connect TOCTOU。
- DNS 解析失败/私网混合均 fail-closed；若 allowlist 域名使用 split-horizon 内网地址，会被拒绝（需显式 `allowPrivateNetwork` 或有意识调整）。
- MCP 默认强制；未配置网关或网关不可用时，MCP 工具会被拒绝（安全优先）。可用 `mcpGateway.enforce:false` 灰度，但不建议生产关闭。
- `CONTROL_PLANE` 回退为 `http://localhost:3000`；生产应显式设置 `DSH_MCP_GATEWAY_URL`。
- 无新增 Migration；审计复用 `authz_log`。

## 6. 结论

- GW-02 三项要求：网络层配置说明、DNS 二次校验、MCP 强制 hook 均已提供代码/配置/测试证据。
- 网络层真实强制与 DSH MCP 端到端仍 **NOT RUN**，按 lead 指示在证据中明确标注。
- 未 commit/push；等待 QA 复验。
