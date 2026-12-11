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

## 5. 第二轮更新（2026-11-13，只追加，与上文不一致处以本节为准）

### 5.1 限流计数：已加键数上限与过期清理（更正 §1.5）

- §1.5“计数无上限、无清理”已由第二轮修复：
  - 每个新的自然分钟窗口首次请求时，清理所有上一窗口及更早的计数键；
  - 计数键数上限默认 `10000`，可用环境变量 `GATEWAY_RATELIMIT_MAX_KEYS`（正整数）覆盖；非法值（非数字、0、负数、小数）回退默认并写告警日志；
  - 当前窗口内新键数超过上限时 **fail-closed**：`POST /gateway/check` 返回 `503 GATEWAY_RATELIMIT_CAPACITY`，写 `authz_log`（`action=gateway.ratelimit`，allowed=false，data_scope 含 `keys`/`maxKeys`/`tenantId`）；已有键继续正常计数。
- 运维注意：
  - 上限按“单个窗口内不同（租户 × resource）组合数”估算，留足余量；被频繁触发说明有调用方在刷不同 resource 名，按审计排查；
  - 一期单实例、重启清零（§1.1–§1.4）不变；多实例共享计数（Redis）仍是二期 OQ。

### 5.2 出站代理只能部署在节点本地或受控网段（补充 §2）

- **代理不认证调用方。** 任何能连到代理端口的进程都会以代理自身的身份调用网关、并按代理身份的租户放行。
- 部署要求：
  1. 默认、也是推荐方式：每个节点本地一个代理，监听 `127.0.0.1`；
  2. 共享代理只允许放在受控网段：必须显式设置 `GW_EGRESS_ALLOW_NON_LOOPBACK=true`（否则启动拒绝），并用防火墙把代理端口限定为指定节点；启动日志会写告警；
  3. 不得把代理端口暴露到办公网或公网。
- 对齐项：D-15 方案 F3/F4（节点到代理的认证、证书与网段边界）仍待 FLT/SEC 确认；在定论前按上面 1、2 执行。
- `GW_EGRESS_TIMEOUT_MS` 非法值回落默认 2000 并告警；日志字段见 `deploy/egress-proxy/README.md` §7.3。

### 5.3 方案 C 已在网关使用侧实现

- 持有 `tenant-gateway-admin` / `tenant-admin` 的用户，去重后的 `tenantIds` 数量 `!== 1` 时，写规则一律 `403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED`（写 `authz_log`），`defaultTenantId` 和规则前缀都不放宽；平台管理员不受影响。
- 运维影响：多租户运维人员需按租户分别开账号（方案 C 的已知代价）。授予侧校验（`policy.ts`）归 SEC。

### 5.4 GET /gateway/rules 改为 SQL 层按租户前缀过滤

- 非平台管理员只查询两类行：不含 `tenant:` 的全局规则候选，以及 `left(resource, 前缀长度) = 'tenant:<本租户>:'` 的行（参数化、逐字等值比较，`tenant:1:` 不会匹配 `tenant:10:`）；结果再经 `parseRuleResource` 复核，不合规的旧规则名对非管理员隐藏。
- 前缀解析加固：资源名含 Unicode 格式字符（零宽空格等，`\p{Cf}`）一律 400；全局规则名经 NFKC 归一化和百分号解码后若含 `tenant:`，400 `GATEWAY_RULE_TENANT_INVALID`。已知限制：同形异体字（如西里尔字母）不在 NFKC 归一化范围内，二期随 tenant_id 列（§3 OQ）根治。

### 5.5 一期已知限制（不改代码，部署须知）

1. **规则写入的 allow 审计与规则落库不在同一事务。** `POST /gateway/rules` 先写 `authz_log`（allowed=true），成功后再 `INSERT … ON CONFLICT` 写 `gateway_rule`；若落库失败，会留下一条“允许”审计而规则未变。审计核对时以 `gateway_rule.updated_at` 与审计时间对照；二期考虑同事务或补偿记录。
2. **`AUTH_DISABLED=true` 会绕过全部鉴权。** 网关规则写入、租户隔离、方案 C 在该模式下都不生效（审计 reason 记为 `AUTH_DISABLED`）。**生产环境禁止开启**；部署检查清单增加一项：确认生产环境未设置 `AUTH_DISABLED`（TC-D3-SEC-05 已要求强制设置 `DEPLOYMENT_ENV`，只有开发环境允许 `AUTH_DISABLED`）。

### 5.6 检查清单补充

- [ ] 生产环境未设置 `AUTH_DISABLED=true`
- [ ] `GATEWAY_RATELIMIT_MAX_KEYS` 已按规模评估（或使用默认 10000）
- [ ] 代理监听 `127.0.0.1`；如为共享代理，已设置 `GW_EGRESS_ALLOW_NON_LOOPBACK=true` 并完成防火墙限定
- [ ] 代理日志（stdout JSON 行）已接入日志采集并按审计保留口径保存
- [ ] 持有租户网关管理角色的账号均只属于一个租户

### 5.7 `/gateway/egress/check` 响应新增字段：`tenantId`、`tenantSource`（2026-11-13 第二轮补充，Manager 18:54）

> 只追加，不改上文。与 `deploy/egress-proxy/README.md` §8 内容一致。

- 适用接口：`POST /gateway/egress/check`（第二轮新增字段，原有字段不变；调用方可忽略未知字段）。
- `tenantId`（string 或 `null`）：网关按**调用方认证身份**判定的租户，不取请求体自报值作权威。代理身份为服务主体时是 `SERVICE_TENANT_ID` 对应的服务租户，为节点证书时是证书登记的租户；多租户用户未选择、无租户成员资格或未注入身份时为 `null`。出站代理把它写进日志的 `tenant` 字段。
- `tenantSource`（string）：`tenantId` 的来源，取值：

| 取值 | 含义 |
|---|---|
| `identity` | 由身份唯一确定（单租户用户、节点证书、服务身份；或平台管理员未选择时取其 `defaultTenantId`，没有则为 `null`） |
| `identity-verified` | 请求体带了 `tenantId`，且已校验属于调用方 |
| `identity-multi` | 多租户用户未选择租户，`tenantId=null` |
| `identity-none` | 调用方没有租户成员资格，`tenantId=null` |
| `platform-admin-selector` | 平台管理员用请求体 `tenantId` 选择的租户（未做成员校验） |
| `unauthenticated-unverified` | 未注入身份（仅进程内嵌入 / 测试；生产认证钩子已对 `/gateway/*` 强制认证），`tenantId=null` |
| `auth-disabled-unverified` | `AUTH_DISABLED=true` 开发模式，`tenantId` 为请求体自报值、未校验（生产禁止） |

- 哪些响应带这两个字段：
  - **带**：放行 `200`（`allowed:true`）；策略拒绝 `403`（域名拒绝、私网 DNS、DNS 解析失败等，`error.code` 为 `EGRESS_*`）；审计写入失败 `503 GATEWAY_AUDIT_UNAVAILABLE`。
  - **不带**：缺目标 `400 EGRESS_TARGET_REQUIRED`；租户校验失败 `403 TENANT_ACCESS_DENIED` / `400 TENANT_ID_INVALID`（此时尚未确定租户，代理日志 `tenant` 记 `null`）；认证钩子返回的 `401`。

### 5.8 限流计数键上限由所有租户共用（TC-GW-03 补充，Manager 2026-11-13 19:21）

> 只追加，不改上文。

1. **一期已知限制：** 限流计数键上限 `GATEWAY_RATELIMIT_MAX_KEYS`（默认 10000）是网关进程内**所有租户共用**的一个总数，不按租户分配。一个租户在同一分钟窗口内刷大量不同的 resource 名，就可能占满上限；此后其他租户的**新**计数键会被 fail-closed 拒绝（`POST /gateway/check` 返回 `503 GATEWAY_RATELIMIT_CAPACITY`，写 `authz_log`，`action=gateway.ratelimit`，allowed=false），已有键不受影响，下一个窗口开始时过期键被清理后恢复。排查时按审计里的 `tenantId` / `keys` / `maxKeys` 定位占用方。
2. **二期 OQ：** 按租户分配计数键配额（每租户上限 + 总上限），与 Redis 多实例共享限流（§5.1 已列二期 OQ）一起做。

### 5.9 证书来源与试点准入：按平台 CA 一期口径（补记 2026-11-14，TC-P1-CLOSE-GW-01）

> 依据 `../decisions/decision-log-2026-11-13.md` 第 391–401 行 22:08 裁定。只追加，前文原文保留；前文（§2.2 `GW_EGRESS_CA_FILE` 说明、§2.3、§4 检查清单）中与本节冲突的证书来源与准入表述，以本节为准。测试方案见 `./GW-D15-live-env-test-plan-2026-11-13.md` §10。

- **证书来源：** 一期由平台 CA 签发。节点本地生成私钥和 CSR（钥匙串或 TPM，私钥不出节点），凭一次性 enrollment token 向 SEC 申请，平台 CA 自动签发并登记指纹；第 60 天自动轮换，保留 7 天双证并行。
- **GW 部署：** 治理面网关和出站代理配置为信任平台 CA 根。具体配置方式（是否沿用 `MTLS_CA_FILE` / `GW_EGRESS_CA_FILE` 指向平台 CA 根、由谁分发）待 SEC/CA 文档确定。
- **试点准入：** 人工配 PEM 或 `MTLS_CA_FILE` 只用于开发自测，不作为试点准入。准入以平台 CA「申请—签发—登记—轮换—吊销」链路实测通过为准（测试方案 §10.4 PCA-01～06）。
- **吊销：** 依赖 SEC 广播；一期不上完整的企业 CRL/OCSP。
- **企业 CA：** 企业 CA import 放二期；S7（企业 CA 实测是否算 E3）不作为一期准入。
- **已知差异：** 现有节点登记每个节点只存一个证书指纹（`node.certificate_fingerprint`），按现状不支持 7 天双证并行，待 SEC / FLT 确认（测试方案 §10.7 S11）。
- **状态：** D-15 实测仍暂停，等 li 确认环境就绪；§4 检查清单中“D-15 方案用例在实环境执行”仍为 **NOT RUN**。
- **勘误（2026-11-14）：** 本节“平台 CA 自动签发并登记指纹”中的登记，指平台 CA 签发流程自动登记指纹（具体执行方待 SEC/CA 文档确定），不预设由 SEC 登记；见测试方案 §10.9。
- **勘误（2026-11-14）：** 本节“GW 部署”一条（第 212 行）按测试方案 §10.10 O2 的口径理解：人工配置 PEM / `MTLS_CA_FILE` 本身不构成试点准入；信任根怎么配置，待 CA 切片 CA-7 定。
- **勘误（2026-11-14）：** 第 219 行中的“待 CA 切片 CA-7 定”更正为“待 SEC/CA 文档确定（N4 adopted-decisions:47；trust-root-contract §4；实现切片编号待 Manager 与 li 定范围后另定，project-plan:131）”；「CA-7」编号无出处，作废。见测试方案 §10.11。
