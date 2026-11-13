# GW 一期部署说明（单实例 / 强制出站代理 / tenant: 前缀约定）

- 日期：2026-11-13（UTC+8）
- 状态：**PROPOSED / 部署说明**。依据 Manager 裁定（2026-11-13）：限流计数在进程内，多实例需 Redis，已登记为二期 OQ；**一期按单实例部署**。
- 适用代码：`governance/src/gateway.ts`（P1-01/P1-02 版本，QA 复验中，本文不改代码）、`deploy/egress-proxy/gw-egress-proxy.mjs`（TC-GW-02，PROPOSED）。
- 关联：`./GW-D15-live-env-test-plan-2026-11-13.md`（TEN-09 多实例计数、ENF-*、CA-GW-*）、`./TC-GW-02-evidence.md`、`../../../../deploy/egress-proxy/README.md`。
- 真实部署与网络验收：**NOT RUN**（见 D-15 方案）。

## 1. 一期必须单实例部署治理面网关

### 1.1 结论

- 承载 `/gateway/*` 路由的 governance 进程，一期**只能运行 1 个实例**（1 个 Node 进程、1 个副本）。
- 不得使用：K8s `replicas > 1`、HPA、PM2/Node `cluster` 多 worker、多台主机 + 负载均衡轮询、蓝绿/滚动发布期间新旧两个实例同时接流量。
- 如需高可用，一期只允许**冷备**（主实例停止后再启动备实例），并接受计数清零（见 1.4）。

### 1.2 为什么

`POST /gateway/check` 的限流计数存放在进程内存：

- `gateway.ts:415` `const counters = new Map<string, { window: number; count: number }>()`，在注册路由时创建，属于单个进程。
- 键为 `${counterTenant}\u0000${resource}`，按**自然分钟**窗口计数（`Math.floor(Date.now()/60000)`），超过 `gateway_rule.rate_limit`（无规则时默认 60）返回 `allowed:false`。
- 没有任何跨进程共享存储（无 Redis/DB 计数）。共享计数（Redis 等）是**二期 OQ**，一期不实现。

### 1.3 多实例会出什么问题

| 场景 | 后果 |
|---|---|
| N 个实例 + 负载均衡轮询 | 每个实例各自计数，实际放行上限约为 **N × rate_limit**，限流形同放大 N 倍 |
| 会话粘滞（sticky） | 只能缓解同一客户端；同一租户/资源的请求来自多个节点/会话时仍分散计数，上限仍不可控 |
| 滚动/蓝绿发布期间新旧实例同时在线 | 发布窗口内上限翻倍，且新实例从 0 计数 |
| 实例间结果不一致 | 同一分钟内同一 tenant+resource 在不同实例得到不同 `count`/`allowed`，审计与排障难以对齐 |

注：P1-02 的租户隔离（计数键含租户、跨租户拒绝、`authz_log` 审计）在多实例下仍然生效；失效的只是“全局一致的限流上限”。D-15 方案 TEN-09 记录了该项验证。

### 1.4 重启会清零计数

- 进程重启、崩溃、发布、冷备切换后，`counters` 全部丢失，所有 tenant+resource 从 0 重新计数。
- 后果：重启后的当前分钟内可再放行一整份 `rate_limit`（最坏情况下单分钟放行接近 2 × rate_limit）。
- 运维要求：避免在业务高峰频繁重启；发布记录中注明重启时间，便于解释限流异常。

### 1.5 计数无上限、无清理（运维注意）

- `counters` 只在同一键进入新分钟时**重置该键的计数**，**从不删除键**；没有 TTL、没有容量上限、没有定期清理。
- 键空间 = 出现过的 (租户 × resource) 组合。`resource` 来自请求体：对全局形式的 resource，不要求 `gateway_rule` 中存在对应规则（无规则时按默认 60 计数），因此不同的 resource 字符串都会新增一个键。
- 已认证、且通过租户检查的调用方可以借此让进程内存随不同 resource 名单调增长（每键几十到一百多字节量级）。
- 运维注意：
  1. 监控 governance 进程 RSS/堆内存，设置告警阈值；
  2. 内存持续增长时，可通过**计划内重启**回收（代价见 1.4）；
  3. 关注 `authz_log` 中 `action='gateway.ratelimit'` 的异常调用方；
  4. 计数清理/上限属于代码改动，需单独授权（与二期 Redis OQ 一并评估），本说明不改代码。
- `/gateway/check` 只返回判定（`allowed/count/limit`），调用方必须自己执行拒绝；网关本身不拦截后续业务请求。

## 2. 强制出站代理 `gw-egress-proxy.mjs` 部署要点

### 2.1 作用

- 节点/DSH 的 HTTP(S) 出站一律经本代理。代理对每个目标先调用 `POST /gateway/egress/check`，**只在网关明确放行时**转发，并且**只连接网关返回的 `pinnedIp`**（防 check→connect 之间的 DNS rebinding）。
- squid 样例（`deploy/egress-proxy/squid.conf`）只做域名 ACL，不调用 `/gateway/egress/check`，也不使用 `pinnedIp`，**不能作为一期强制点**；可作为额外一层域名 ACL 叠加，但不能替代本代理。

### 2.2 环境变量

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `GW_EGRESS_GATEWAY_URL` | 是 | — | 治理面地址，如 `https://governance:3000`；缺失时启动即失败 |
| `GW_EGRESS_GATEWAY_TOKEN` | 二选一 | — | Bearer 令牌（见 2.3）；以密钥文件/密钥管理注入，**不要写进命令行或镜像** |
| `GW_EGRESS_CLIENT_CERT_FILE` / `GW_EGRESS_CLIENT_KEY_FILE` | 二选一（成对） | — | mTLS 客户端证书/私钥；只配一个会启动失败 |
| `GW_EGRESS_CA_FILE` | 否 | 系统 CA | 校验治理面服务端证书的 CA（企业 CA 场景必配） |
| `GW_EGRESS_TIMEOUT_MS` | 否 | `2000` | 调用 `/gateway/egress/check` 的超时；超时按拒绝处理 |
| `GW_EGRESS_LISTEN_HOST` | 否 | `127.0.0.1` | 监听地址；作为节点共享代理时改为内网地址（不要暴露到公网） |
| `GW_EGRESS_LISTEN_PORT` | 否 | `3128` | 监听端口 |

- 端口白名单（代码默认）：CONNECT 只允许 443，明文 HTTP 只允许 80；其他端口 403 `GW_EGRESS_PORT_DENIED`。
- 客户端设置 `HTTP_PROXY` / `HTTPS_PROXY` 指向代理；HTTP 请求必须是绝对 URL（否则 400 `GW_EGRESS_ABSOLUTE_HTTP_URL_REQUIRED`）。
- 会话：客户端可带 `x-eaagp-session-id`，代理作为 `sessionId` 转给网关（网关记为 `claimedSessionId`，`sessionVerified=false`），转发上游前剥离该头。

### 2.3 与网关的身份

- 代理**不转发客户端自报的 tenantId**；租户完全由网关按代理自身的认证身份推导（P1-02：`tenantSource=identity`）。
- 现状可选身份（均需与 FLT/SEC 对齐，见 D-15 方案 F5/S1）：
  1. **mTLS 服务身份**（推荐方向）：代理证书指纹登记在 `SERVICE_PRINCIPALS`（当前只接受 `sec|flt` 两个值），租户取 `SERVICE_TENANT_ID`（全局单值）。问题：没有专门的 `gw-proxy` 服务身份；一个治理面只有一个服务租户，**多租户共用一个代理时无法区分租户**。
  2. **节点证书**：每个节点/租户各部署一个代理，用该节点证书调用；租户 = 节点证书租户。需 FLT 确认是否允许代理复用节点证书。
  3. **Bearer 令牌**：仅限开发/冒烟；令牌对应的是用户身份，不适合作为生产代理身份。
- 结论：一期建议**一租户一代理**（或一节点一代理），在 S1/F5 定论前不做多租户共享代理。

### 2.4 fail-closed 语义

| 情况 | 代理行为 |
|---|---|
| 网关返回 `allowed:true` 且有合法 `pinnedIp` | 转发，连接 `pinnedIp`（HTTP 保留 Host；CONNECT 建隧道，TLS SNI 由客户端保持） |
| 网关返回 400/403（域名拒绝、私网 DNS、租户拒绝等） | 403，`x-eaagp-egress: <网关原因码>` |
| 网关 401/5xx、超时、不可达、URL 无效 | 503（`GATEWAY_HTTP_<status>` / `GW_EGRESS_GATEWAY_UNAVAILABLE`），**不放行** |
| 网关放行但没有合法 `pinnedIp` | 503 `GW_EGRESS_PINNED_IP_MISSING`，不自行解析 DNS |
| 网关审计写入失败（`GATEWAY_AUDIT_UNAVAILABLE`） | 503，不放行 |
| 端口不在白名单 / 非绝对 URL / CONNECT 目标非法 | 403 / 400 / 400 |
| 上游连接失败 | 502 `GW_EGRESS_UPSTREAM_FAILED` |

- 判定审计写在网关 `authz_log`（`action='gateway.egress'`）；代理侧 `GW_EGRESS_*` 只写代理自身日志（`onDecision`），不进 `authz_log`（S4 待 SEC 确认）。
- 网关不可用 = 节点/DSH 全部出站中断，这是设计选择（安全优先）；部署时需把网关可用性纳入监控。

### 2.5 防火墙只放代理

- 节点/DSH 主机：出站默认拒绝，只放行
  1. 到代理的监听端口（如 `<PROXY_IP>:3128`）；
  2. 到治理面、NATS、DB 等平台内部依赖（按实际清单逐条放行）；
  3. loopback 与已建立连接。
- 代理主机：出站只放行 80/443（以及到治理面的连接）；**入站**只允许节点网段访问代理端口。
- 规则示例见 `deploy/egress-proxy/README.md` §2（nftables）；**任何防火墙规则必须先在受控环境验证并准备回滚**，错误规则会切断治理面/NATS/DB。
- 只部署代理而不收紧防火墙 = 节点可直连绕过，TC-GW-02 完成标准不成立；验证见 D-15 方案 ENF-01..10。
- MCP：防火墙只能挡网络直连；“绕过 `/gateway/mcp/check` 直接调 MCP 工具”还依赖 PEP `tools/pre-execute` hook 和 MCP server 侧认证（D-15 MCP-01..05）。

## 3. `tenant:` 前缀是一期约定；tenant_id 列为二期 OQ

- 一期 `gateway_rule` 表**没有 tenant_id 列**，租户归属用 resource 名前缀表达：
  - 租户规则：`tenant:<tenantId>:<resource>`，前缀必须小写，`tenantId` 匹配 `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`，`<resource>` 非空且不得再含 `tenant:`；
  - 全局规则：不以 `tenant:` 开头且不包含 `tenant:`（仅平台管理员可写）；
  - 其他形式（大写前缀、缺 tenantId、嵌套前缀、含空白/控制字符）→ 400 `GATEWAY_RULE_TENANT_INVALID`。
- 租户网关管理员角色：`tenant-gateway-admin`（`tenant-admin` 为 alias），只能写自己租户的 `tenant:<tenantId>:` 规则。
- 已知限制：租户隔离依赖字符串约定；改租户 ID、批量迁移、按租户查询/索引都不方便。
- **二期 OQ**：`gateway_rule` 增加 tenant_id 列（含迁移与回填现有前缀规则、唯一键调整）。一期**不改表结构**、不动 `migrations.mjs`。

## 4. 部署检查清单（一期）

- [ ] governance（含 `/gateway/*`）只有 1 个实例；无 cluster/多副本/HPA；发布方式为停旧起新
- [ ] governance 内存监控与告警已配置；计划内重启流程已知会业务方（计数清零）
- [ ] 每个租户（或节点）有独立 `gw-egress-proxy`，身份方式已与 FLT/SEC 确认
- [ ] 代理令牌/证书以密钥方式注入；`GW_EGRESS_CA_FILE` 指向企业 CA（如适用）
- [ ] 节点/DSH 防火墙默认拒绝出站，只放代理与平台内部依赖；已验证回滚
- [ ] PEP `mcpGateway.enforce` 保持默认开启；`DSH_MCP_GATEWAY_URL` 显式配置
- [ ] 现有规则名符合 `tenant:<tenantId>:<resource>` / 全局约定
- [ ] D-15 方案中 ENF/MCP/TEN/CA 用例在实环境执行并归档证据（当前 **NOT RUN**）
