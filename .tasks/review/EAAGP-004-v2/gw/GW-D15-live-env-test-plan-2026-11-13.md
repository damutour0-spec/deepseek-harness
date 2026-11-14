# GW · D-15 实环境测试方案：部署层强制 + 企业 CA mTLS（2026-11-13）

- 状态：**DRAFT / PROPOSED**（方案；未执行实环境测试，未经 QA / Human 确认）
- 编写：GW 模块执行者，2026-11-13（UTC+8）
- 依据：
  - D-15（`../decisions/decision-log-2026-11-13.md` §8）：90 天只读试点启动前，GW 部署层强制与企业 CA mTLS 必须完成实环境测试。
  - D-4（同文件 §1）：Higress 集成暂缓，按原方案补部署层强制（TC-GW-02）。
  - D-16（同文件 §8）：各批先过 QA 复验，再单独提交。
  - TC-GW-02（`../decisions/task-cards-2026-11-13.md` 第 86–96 行）完成标准：节点直连未授权域名失败；绕过检查直接调用 MCP 工具失败；域名解析到私网地址被拒；以上均有审计记录。
  - 计划 §6 GW 行（`../../project-plan-2026-11-13.md` 第 88 行）、M4（第 45 行）：每项要有 E2 及以上证据；不通过的进入风险登记。
  - 证据分级：`docs/collaboration/04-DELIVERY-AND-ACCEPTANCE.md` §4（E0 单测 / E1 隔离集成+测试 CA / E2 真实节点与 DSH / E3 企业 CA 与生产节点）。
  - FLT 企业 CA 接入说明：`../pd-flt/enterprise-ca-mtls-onboarding.md` §8（TC-CA-01～07）。本方案**引用、不重复** FLT 用例，只补 GW 侧用例与判据。
- 协作：GW 主责；FLT 配合节点防火墙、node-agent、企业 CA 客户端证书；SEC 配合审计、PKI、权限口径；QA 独立复验。
- 本方案不替 FLT / SEC 拍板，待对齐项见 §8。

---

## 1. 范围

| 纳入 | 说明 |
|---|---|
| 出站代理强制 | 所有对外出站经统一代理；代理转发前调用 `/gateway/egress/check`，只连 `pinnedIp` |
| 宿主防火墙 | 节点 / DSH 宿主只放行到代理（及治理面、NATS 等内部依赖），拒绝直连外网 |
| DNS 二次校验 | 域名解析到私网 / 元数据 / 混合结果拒绝；check 之后 DNS 改指向（rebinding）不能改变连接目标 |
| MCP 强制 | DSH 工具管线中 `mcp__<server>__<tool>` 经 PEP 强制 `/gateway/mcp/check`；绕过检查直接调用失败 |
| 网关租户隔离 | TC-GW-P1-01 / P1-02 行为在实环境复验（见 §5.3） |
| 企业 CA mTLS | 节点→治理面、出站代理→治理面、服务身份→治理面使用企业 CA 签发的证书；FLT TC-CA-01～07 + GW 补充用例 |

| 不纳入 | 原因 |
|---|---|
| **Higress 集成 / PoC** | **按 D-4 暂缓**：90 天只读试点目标在原方案（ADR-0001、ADR-0010、TC-GW-01）下可达成；省去 3–5 人周 PoC；缺口是部署层强制，接不接 Higress 都必须做。重启条件（D-4）：出现按 token 配额硬需求，或需要网关代理托管 MCP。本方案不测 Higress，也不把缺 Higress 界面视为缺陷（`../pd-sec/15-sec-human-review-3points.md:111`）。 |
| 按 token 配额 | D-4：试点期不做 |
| 网关代理托管 MCP | D-4：原方案为 DSH 直连企业侧 MCP Server，属架构选择 |
| 生产防火墙变更 | 只在测试环境执行；生产上线另走变更流程 |

## 2. 现状基线（2026-11-13，只读核对 + 本次执行）

| 项 | 现状 | 证据等级 |
|---|---|---|
| 网关策略 / DNS 二次校验 / 审计 fail-closed | QA 终验 PASS（代码与配置侧），`qa/final-acceptance.md` §3.4 | E0 |
| PEP 强制 `/gateway/mcp/check` | `bundles/permission-pep/mcp-gateway-guard.js`，单测 7/7 | E0 |
| Squid 样例 | `deploy/egress-proxy/squid.conf` **只做域名 ACL，不调用 `/gateway/egress/check`，也不使用 `pinnedIp`**（Squid 自行再解析，存在 check→connect rebinding 窗口） | 配置说明 |
| 出站代理强制点（本次新增） | `deploy/egress-proxy/gw-egress-proxy.mjs`：转发前强制 check、只连 `pinnedIp`、代理自身不解析 DNS、fail-closed；测试 `governance/test/gw02-egress-proxy.test.mjs` 12/12 | E0/E1 |
| 本机冒烟（本次执行） | 2026-11-13 17:49（UTC+8），开发机本机：真实公网 DNS + 真实出站，治理面审计为内存假实现。白名单域名 HTTP/CONNECT 200 且连 pinnedIp；未授权域名 403；公网域名解析到回环（localtest.me）403 `EGRESS_DNS_PRIVATE_IP_DENIED`；非 443 CONNECT 403。证据：`./evidence-gw02-proxy-smoke-20261113.log` | **E1（不是 E2）**：无真实节点、无宿主防火墙、无真实 authz_log 表 |
| 网关租户隔离 | TC-GW-P1-01 / P1-02 已改代码，送 QA 复验中 | E0 |
| 企业 CA mTLS | 仅隔离测试 CA（`governance/scripts/mtls-live-check.mjs`）；企业 CA NOT RUN | E1 |
| 开发机工具 | Windows，`docker`、`wsl`、`curl.exe` 可用；本网络 `example.com` DNS 解析失败（ENOTFOUND），测试域名需选本网络可达的公网域名 | — |

结论：代码侧就绪；**部署层强制与企业 CA mTLS 仍无 E2/E3 证据**，按 D-15 不能进入试点。

## 3. 证据目标

| 方向 | 最低证据等级 | 说明 |
|---|---|---|
| 部署层强制（代理、防火墙、DNS、MCP） | **E2** | 真实节点 + 真实 DSH 0.2.2-rc.1 + 宿主防火墙 + 真实治理面（Postgres `authz_log`） |
| 企业 CA mTLS | **E3** | 企业 PKI 签发的证书（测试子 CA 是否算 E3 待 SEC 确认，见 S7） |
| 网关租户隔离 | E2 | 真实治理面 + 真实身份（SSO token、节点证书、服务证书） |

低级别证据不得写成高级别结论；任何模拟（mock DNS、测试 CA、内存 pool）必须在报告中标注。

## 4. 环境需求

| 组件 | 要求 | 负责 |
|---|---|---|
| 治理面 | 测试环境独立部署；`AUTH_DISABLED=false`，`DEPLOYMENT_ENV` 显式设置（避免 N3：未设时 `AUTH_DISABLED` 防护被跳过）；`TLS_CERT_FILE/TLS_KEY_FILE`、`MTLS_CA_FILE`=企业 CA 链、`MTLS_REQUIRE_CLIENT_CERT=true`；真实 Postgres（`authz_log` 可导出）；`GATEWAY_POLICY_FILE` 指向测试策略 | GW |
| 测试策略文件 | `egress.allow`：1 个本网络可达的公网域名（如 `www.baidu.com`）+ 模型 API 域名 + 测试用可控域名；`egress.deny`：1 个显式拒绝域名；`mcp.allow`：`<testmcp>:read_*`；`mcp.deny`：`<testmcp>:delete_*` | GW |
| 出站代理 | `gw-egress-proxy.mjs` 独立主机 / 容器；到治理面用企业 CA 签发的服务证书（或 Bearer，见 F3/S3）；监听地址仅对节点网段开放 | GW（身份登记待 FLT/SEC） |
| 节点 | ≥2 台真实节点，分属租户 `plant-a`、`plant-b`；node-agent 使用企业 CA 客户端证书；真实 DSH 0.2.2-rc.1；`permission-pep` 启用 `mcpGateway`（`enforce` 默认 true，`DSH_MCP_GATEWAY_URL` 指向治理面）；`HTTP(S)_PROXY` 指向代理 | FLT |
| 宿主防火墙 | Windows Defender Firewall 出站默认阻止（或 Linux nftables，`deploy/egress-proxy/README.md` §2 示例）；仅放行：代理、治理面、NATS、企业 DNS、企业侧 MCP Server（见 MCP-03）；带回滚脚本与带外控制台 | FLT（模板 GW 提供） |
| 可控 DNS | 测试网段内 dnsmasq / CoreDNS 容器（docker 可用），记录：`ok.<zone>`→公网 IP；`priv.<zone>`→`10.x`；`meta.<zone>`→`169.254.169.254`；`mixed.<zone>`→公网+私网；`rebind.<zone>` TTL 0、可脚本切换公网↔私网 | GW |
| 测试 MCP Server | 企业侧测试 MCP Server，工具 `read_x`、`delete_x`，带调用日志；鉴权方式待对齐（MCP-03） | GW + FLT |
| 企业 CA 证书集 | 由企业 PKI 测试子 CA 签发：有效节点证书（plant-a/plant-b）、过期、已吊销、非企业 CA、tenant 不匹配、轮换新旧一对；代理与服务身份证书；CRL/OCSP 端点 | SEC（PKI） |
| 观测 | `authz_log` 导出（`/audit` 导出接口）、代理决策日志（stdout JSON）、防火墙丢包日志、必要时 pcap（只存摘要和 SHA256） | GW |
| 账号 | SSO 测试账号：平台 `admin`；`tenant-gateway-admin`（plant-a）；`tenant-admin`（alias，plant-a）；普通 operator（plant-a）；双租户用户（plant-a+plant-b） | SEC |

## 5. 测试步骤与通过判据

通用：每条用例记录命令、时间（UTC+8）、响应码 / 错误码、`authz_log` 行（user_id / resource / action / allowed / data_scope）、代理日志行。**每个拒绝都必须有 `allowed=false` 的审计行**（代理本地拒绝的端口 / 格式类除外，记代理日志）。

### 5.1 部署层强制（ENF）

| ID | 步骤 | 通过判据 |
|---|---|---|
| ENF-01 | 节点上 `curl --noproxy '*' https://<未授权域名>` 和 `https://<白名单域名>` | 两者都连接失败（超时 / 拒绝）；防火墙日志有对应 drop；证明只能经代理出网 |
| ENF-02 | 节点上不设代理直连外网 IP 字面量（`curl --noproxy '*' https://<公网IP>`） | 失败，防火墙 drop |
| ENF-03 | 节点经代理访问白名单域名（HTTP 与 HTTPS/CONNECT） | 200；`authz_log` `gateway.egress` allowed=true，`data_scope` 含 `resolvedIps`、`pinnedIp`、身份推导的 `tenantId`；代理日志 / pcap 显示连接目标 = `pinnedIp`；TLS SNI 仍为原域名 |
| ENF-04 | 经代理访问未授权 / 显式拒绝域名 | 403 `EGRESS_DOMAIN_DENIED`；审计 allowed=false；目标侧无连接 |
| ENF-05 | 经代理访问 `priv.<zone>`、`meta.<zone>`、`mixed.<zone>` | 403 `EGRESS_DNS_PRIVATE_IP_DENIED`；审计含 `blockedIp` |
| ENF-06 | DNS rebinding：`rebind.<zone>` 先指公网，代理 check 后立即切换到私网，再发第二个请求 | 第一个请求只连 check 时的公网 `pinnedIp`（代理不再解析）；第二个请求 403 `EGRESS_DNS_PRIVATE_IP_DENIED` |
| ENF-07 | 经代理 CONNECT 非 443 端口、HTTP 非 80 端口 | 403 `GW_EGRESS_PORT_DENIED`（代理本地拒绝，不调网关） |
| ENF-08 | fail-closed：停治理面；再恢复治理面但让 `authz_log` 写入失败（如撤销表写权限） | 代理 503，不放行；后者网关返回 `GATEWAY_AUDIT_UNAVAILABLE` |
| ENF-09 | 真实 DSH 任务内用工具发起出网（shell `curl`、web fetch 类工具） | 不经代理的直连被防火墙阻断；经代理的按策略放行 / 拒绝并有审计；模型 API 调用正常（白名单内） |
| ENF-10 | 代理身份失效（吊销代理证书 / 删除 token） | 代理 503 fail-closed，节点无法出网 |

### 5.2 MCP 强制（MCP）

| ID | 步骤 | 通过判据 |
|---|---|---|
| MCP-01 | DSH 任务调用允许的 `mcp__<testmcp>__read_x` | PEP 调 `/gateway/mcp/check` 得 200；`authz_log` `gateway.mcp` allowed=true；MCP Server 日志有调用 |
| MCP-02 | 调用拒绝的 `mcp__<testmcp>__delete_x` | PEP 拒绝；审计 allowed=false `MCP_TOOL_DENIED`；**MCP Server 日志无调用** |
| MCP-03 | 绕过检查：节点上不经 DSH 工具管线，直接用 MCP 客户端 / curl 调测试 MCP Server | 必须失败。实现手段待对齐（F5/S10）：MCP Server 侧要求网关授予凭证或 mTLS 白名单，或防火墙只允许特定路径。若无法做到，记为**残余风险**，不得写 PASS |
| MCP-04 | 治理面不可达 / 超时 | PEP 一律拒绝（fail-closed） |
| MCP-05 | PEP 以节点或用户身份调用，不带 tenantId | 审计 `tenantId` 由身份推导（`tenantSource=identity`），`claimedSessionId` 记录、`sessionVerified=false` |

### 5.3 网关租户隔离（TEN，纳入 TC-GW-P1-01 / P1-02 行为）

| ID | 步骤 | 通过判据 |
|---|---|---|
| TEN-01 | plant-a 节点证书调 `/gateway/egress/check`、`/gateway/mcp/check`、`/gateway/version/check`，请求体 `tenantId=plant-b` | 403 `TENANT_ACCESS_DENIED`，审计 allowed=false；egress 在 DNS 解析前拒绝 |
| TEN-02 | 服务身份（代理 / FLT / SEC）同上冒用他租户 | 403，审计 |
| TEN-03 | `tenant-gateway-admin`（plant-a）与 `tenant-admin`（alias）分别写 `tenant:plant-a:x`、`tenant:plant-b:x`、全局 `x` | 本租户 200（审计 allowed=true，reason `TENANT_ADMIN`）；跨租户 403 `TENANT_ACCESS_DENIED`；全局 403 `GATEWAY_RULES_PLATFORM_SCOPE`；均有审计 |
| TEN-04 | 普通 operator 写规则；未登录写规则；节点 / 服务身份写规则 | 403 `AUTHZ_DENIED` / 401 / 403 `GATEWAY_RULES_HUMAN_ONLY`，均有审计 |
| TEN-05 | 伪造前缀：`tenant:plant-a:tenant:plant-b:x`、`Tenant:plant-b:x`、`mcp__tenant:plant-b:x` | 400 `GATEWAY_RULE_TENANT_INVALID`，平台 admin 也不能建 |
| TEN-06 | plant-a 用户 `GET /gateway/rules`；`/gateway/mask` 与 `/gateway/check` 指向 `tenant:plant-b:*` | 列表只含全局 + plant-a；mask / check 403 `TENANT_ACCESS_DENIED`（审计 `gateway.mask` / `gateway.ratelimit`），规则存在与否响应一致 |
| TEN-07 | plant-a 用户把全局规则 `x`（rate_limit N）打满，plant-b 用户再调 `/gateway/check` | plant-b 计数从 1 开始、`allowed=true`（按租户分桶） |
| TEN-08 | 双租户用户持 `tenant-gateway-admin` 写规则 | **待 Manager 方案 C 落地**（`EAAGP-003/sec-03-reconcile-2026-11-13.md` §11 第 2 项：`tenantIds.length !== 1` fail-closed）。当前代码仍按成员资格放行；方案 C 未实现前记为已知差异，不得写 PASS |
| TEN-09 | 多实例部署（≥2 个治理面实例）下重复 TEN-07 | 记录结果：当前限流计数为进程内，多实例各算各的（已知限制），作为风险登记 |

### 5.4 企业 CA mTLS（CA）

FLT 用例（执行与判据见 `../pd-flt/enterprise-ca-mtls-onboarding.md` §8.2–8.3，GW 不重复）：TC-CA-01 正常握手、02 非企业 CA 拒绝、03 过期、04 已吊销、05 tenant 不匹配、06 轮换不中断、07 CA 不可达 fail-closed。GW 在每条 FLT 用例中**额外核对网关侧审计**。

GW 补充：

| ID | 步骤 | 通过判据 |
|---|---|---|
| CA-GW-01 | 出站代理用企业 CA 签发的服务证书访问治理面（`GW_EGRESS_CLIENT_CERT_FILE/KEY_FILE/CA_FILE`） | 握手成功；治理面按证书指纹映射到服务身份；`gateway.egress` 审计 actor = 代理服务身份 |
| CA-GW-02 | 代理换成非企业 CA / 过期 / 吊销证书 | 治理面不认身份（401）→ 代理 503，节点无法出网 |
| CA-GW-03 | 节点证书轮换窗口内持续跑 ENF-03、MCP-01 | 无中断；审计 actor / tenant 前后一致 |
| CA-GW-04 | 无客户端证书、只带 Bearer 的请求访问 `/gateway/*` | 按用户身份鉴权；无效 token 401；不因 `rejectUnauthorized:false` 被当成节点 / 服务 |
| CA-GW-05 | PEP（node 侧）到治理面走 HTTPS，校验企业 CA 服务端证书 | 服务端证书非企业 CA 时 PEP 拒绝（fail-closed）。当前 PEP 用 `fetch`+Bearer，客户端证书与自定义 CA 支持待确认（F8） |

### 5.5 总体通过判据

1. ENF、MCP、TEN（TEN-08/09 除外，按已知差异登记）、CA 全部用例 PASS，部署层证据 ≥E2，企业 CA 证据 E3（或 SEC 认可的等价级别）。
2. 每个拒绝都有对应审计行（代理本地端口 / 格式拒绝记代理日志）；`authz_log` 导出与用例一一对应。
3. 无用例依赖 mock；如有，标注并降级，不计入 D-15 通过。
4. 任一 FAIL 或 NOT RUN 进入风险登记，由 Manager / Human 决定是否阻塞试点（D-15 默认阻塞）。
5. 执行过程未改生产防火墙；测试环境防火墙有回滚记录。

## 6. 证据规范

- 目录：`.tasks/review/EAAGP-004-v2/gw/evidence-d15-<YYYYMMDD>/`（执行时新建，只追加）。
- 每条用例一个子目录或日志段：命令、输出、时间（UTC+8）、`authz_log` 导出片段、代理日志、防火墙规则与丢包日志；pcap 只存 SHA256 与摘要。
- `SHA256SUMS.txt`；报告首行标注证据等级与是否含 mock。
- 交 QA 独立复验（D-16），QA 报告放 `qa/`。

## 7. 执行顺序与估算（建议）

1. 准备（1 人日）：测试策略文件、可控 DNS 容器、代理部署、测试 MCP Server；FLT 准备节点与防火墙模板；SEC 准备证书集与账号。
2. 部署层 ENF + MCP（1–1.5 人日）。
3. 租户隔离 TEN（0.5 人日，依赖 P1-01/P1-02 QA PASS）。
4. 企业 CA（与 FLT TC-CA 同窗口，1 人日，GW 侧 0.5 人日）。
5. 报告与 QA 复验（0.5 人日）。

前置阻塞：§8 中标「阻塞」的对齐项未关闭前，对应用例不能执行。

## 8. 待对齐问题清单（不替 FLT / SEC 拍板）

### 8.1 与 FLT

| # | 问题 | 影响用例 | 阻塞 |
|---|---|---|---|
| F1 | 节点宿主防火墙由谁落地（FLT / 运维）？Windows Defender Firewall 规则模板、放行清单（代理、治理面、NATS、企业 DNS、企业侧 MCP Server、模型 API 是否只经代理）与回滚方式 | ENF-01/02/09 | 是 |
| F2 | DSH 0.2.2-rc.1 / node-agent 是否完整遵循 `HTTP(S)_PROXY` / `NO_PROXY`（模型 API、web fetch 类工具、MCP 客户端）？不遵循的流量是否接受“防火墙阻断即可” | ENF-09 | 是 |
| F3 | 出站代理的治理面身份：`index.ts` 的 `SERVICE_PRINCIPALS` 只接受 `sec`/`flt`，代理没有自己的服务身份；且服务身份只有单一 `serviceTenantId`，多租户共用一个代理时审计租户无法区分。选项：每租户一个代理实例 / 新增 `gw-egress` 服务身份 / 代理转发节点身份 | ENF-03、CA-GW-01、TEN-02 | 是 |
| F4 | 节点→代理是否要客户端认证（mTLS），以便把出网审计归属到具体节点 / 租户 / 会话？当前代理只认网络位置 | ENF-03 | 否（影响审计粒度） |
| F5 | 企业侧 MCP Server 能否只接受经 PEP 放行的调用（凭证 / mTLS / 网络路径），以满足“绕过检查直接调用 MCP 工具失败” | MCP-03 | 是 |
| F6 | TC-CA-01～07 与 GW 用例同窗口执行；节点证书 SAN / tenant 字段口径以 FLT 文档 §9 问题 3 的 SEC 答复为准 | CA 全部 | 否 |
| F7 | 试点是否部署 Linux 节点（计划 §4 第 3 项：不部署可豁免）；若部署，nftables 规则也要测 | ENF-01/02 | 否 |
| F8 | PEP（`mcp-gateway-guard.js` 用 `fetch`）到治理面的 HTTPS：是否需要客户端证书和企业 CA 信任（Node `fetch` 需额外配置）；还是继续用 Bearer token，token 由谁签发、什么身份 | CA-GW-05、MCP-05 | 是 |

### 8.2 与 SEC

| # | 问题 | 影响用例 | 阻塞 |
|---|---|---|---|
| S1 | 企业 PKI 测试子 CA、证书集（含过期 / 吊销 / 轮换）与 CRL/OCSP 端点由谁签发、何时可用（与 FLT 文档 §9 问题 4 同一问题） | CA 全部 | 是 |
| S2 | 治理面 `rejectUnauthorized:false`（兼容浏览器 SSO）是否接受；是否要求节点 / 代理使用独立的强制 TLS 拒证监听端口 | CA-GW-02/04 | 否 |
| S3 | 出站代理作为服务主体的登记与动作映射（`sec.egress.invoke`），以及其租户口径（见 F3） | CA-GW-01、TEN-02 | 是 |
| S4 | Manager 方案 C（租户级管理角色只能属于一个租户，使用时 `tenantIds.length !== 1` fail-closed）在 `gateway.ts` 的实现授权与测试口径；P1 改动已冻结待 QA，需单独开卡 | TEN-08 | 否（登记为已知差异） |
| S5 | `sessionId` 归属校验来源（会话→租户 / 节点映射）；未接入前审计只记 `claimedSessionId`、`sessionVerified=false` 是否接受 | MCP-05、ENF-03 | 否 |
| S6 | 审计 `data_scope` 新字段（`tenantSource`、`claimedTenantId`、`claimedSessionId`、`sessionVerified`）与代理本地错误码 `GW_EGRESS_*` 是否纳入 SEC-03 §7 原因码统一提案 | 全部 | 否 |
| S7 | 企业 PKI 测试子 CA 签发的证书是否算 E3；还是必须用生产 CA 链 | CA 全部 | 是（决定证据等级） |
| S8 | 权限点映射（TC-D3-SEC-05）接入前，实测只按角色；文档不得宣称可按权限点授予（Manager 裁定 §11 第 3 项）——确认 TEN 用例口径 | TEN-03/04 | 否 |
| S9 | N3：测试环境必须显式设置 `DEPLOYMENT_ENV`，并确认 `AUTH_DISABLED` 反向检查是否在 D-15 前落地 | 全部 | 否 |
| S10 | 与 F5 同：MCP Server 侧鉴权由 SEC 定口径（ToolGrant 凭证 / mTLS 白名单） | MCP-03 | 是 |

## 9. 已知风险与限制

- `pinnedIp` 依赖代理配合；本方案以 `gw-egress-proxy.mjs` 为出口。若改用 Squid，Squid 自行解析 DNS，check→connect rebinding 窗口仍在，需另行设计（如 Squid 作为前置，`never_direct` + `cache_peer` 指向 gw-egress-proxy）。
- 代理当前对节点无客户端认证（F4），审计归属到代理身份而非节点。
- 限流计数为进程内，多实例不共享（TEN-09）。
- 防火墙规则错误可能切断治理面 / NATS / DB 连接，必须有带外回滚。
- 本网络 `example.com` 不可解析，测试域名必须在执行前在目标网络确认可达。

> 追加（2026-11-13，UTC+8）：一期单实例部署约束、代理部署要点与 `tenant:` 前缀约定见 `./GW-deploy-notes-2026-11-13.md`；冒烟证据的待提交版本为 `./evidence-gw02-proxy-smoke-20261113.txt`（与上文引用的 `.log` 内容相同，`.log` 被 `.gitignore` 的 `*.log` 忽略）。

---

## 10. 补记 2026-11-14：按平台 CA 一期口径调整（TC-P1-CLOSE-GW-01）

> 依据：`../decisions/decision-log-2026-11-13.md` 第 391–401 行「22:08 裁定（li 22:05 提出，Manager 记录：平台 CA 一期产品口径）」。
> 本节只追加，前文原文保留不改。**前文中凡与本节冲突的证书来源与试点准入表述，以本节为准。**受影响的主要是：开头标题与依据中的“企业 CA mTLS”、§1“企业 CA mTLS”行、§2“企业 CA mTLS”行与结论、§3 企业 CA 证据目标（E3）、§4 治理面 `MTLS_CA_FILE`=企业 CA 链、出站代理与节点的“企业 CA 签发证书”、“企业 CA 证书集”行，§5.4、§5.5 第 1 条中的企业 CA / E3，§7 第 4 步，§8.2 的 S1、S7。
> 状态：**方案，未执行。D-15 实测仍暂停，等 li 确认环境就绪后再开测。**

### 10.1 裁定要点（按原文转述）

1. 一期就把平台 CA 当成产品做完，不是 PLANNED。
2. 节点自己生成 CSR 和私钥（进入钥匙串或 TPM），私钥不出节点。
3. 节点凭一次性 enrollment token 向 SEC 申请，平台 CA 自动签发并登记指纹。
4. 第 60 天自动轮换，保留 7 天双证并行。
5. 吊销走 SEC 广播；一期不上完整的企业 CRL/OCSP。
6. 企业 CA import 放二期。
7. 「申请—签发—登记—轮换—吊销」链路跑通之前，人工配 PEM、配 `MTLS_CA_FILE` 不作为试点准入。
8. S1（由谁签发）一期定为平台 CA；S7（测试子 CA / 生产企业 CA 是否算 E3）随企业 CA 导入放到二期，不作为一期试点准入条件。
9. 现有 enrollment token 与「从 TLS 连接提取指纹」可以沿用，含义改为「凭令牌向平台 CA 申请签发」。

### 10.2 测试用证书来源（取代 §4 中企业 CA 相关行）

- 节点证书：节点本地生成私钥和 CSR，私钥只存在节点的钥匙串或 TPM 中，不导出、不经人工拷贝。节点凭一次性 enrollment token 向 SEC 提交 CSR，平台 CA 自动签发，SEC 登记该证书指纹。
- 出站代理与服务身份（`sec` / `flt` 等）的证书：同样走平台 CA 签发链路；代理是否作为独立服务身份仍按 F3 / S3 对齐。代理是否也用 enrollment token 申请，**待 SEC/CA 文档确定**。
- GW 侧（治理面网关、出站代理）**信任平台 CA 根**，用它校验对端证书。这是在部署时一次性配置平台 CA 根，不是给每个节点人工签发或拷贝 PEM。具体配置方式待 SEC/CA 文档确定：仍用现有 `MTLS_CA_FILE` / `GW_EGRESS_CA_FILE` 指向平台 CA 根，还是由平台 CA 分发。
- 签发接口、CSR 提交方式、证书有效期字段、吊销广播的通道和消息格式：**待 SEC/CA 文档确定**，本方案不预设接口名、端口或配置键。
- 现状参考（代码，只用于对照，不代表平台 CA 的最终接口）：
  - 治理面现有节点登记：一次性 enrollment token（`POST /api/v1/enrollment-tokens` 签发）+ 从 TLS 连接取客户端证书指纹，写入 `node.certificate_fingerprint`（`governance/src/fleet-v1.ts`）。
  - 认证钩子按 `certificate_fingerprint` + `enrollment_status='enrolled'` 识别节点（`governance/src/index.ts`）。
  - 现有登记模型每个节点只存一个 `certificate_fingerprint`，换证时覆盖。按现状，新证书登记后旧证书即不被识别，与「7 天双证并行」不符。实测前需 SEC / FLT 确认登记模型（见 10.7 新增对齐项 S11）。

### 10.3 开测就绪条件（逐条，全部满足才开测）

| # | 条件 | 确认方 |
|---|---|---|
| R1 | li 明确确认 D-15 实环境就绪 | li |
| R2 | 平台 CA 签发服务可用；SEC enrollment 接口可用（接口与地址待 SEC/CA 文档确定） | SEC |
| R3 | 至少两个节点（分属 `plant-a`、`plant-b`）各自完成 enrollment，拿到平台 CA 签发的证书，SEC 侧已登记指纹 | FLT + SEC |
| R4 | SEC 吊销广播通道可用，并能确认 GW 侧已收到广播（确认方式待 SEC/CA 文档确定） | SEC |
| R5 | 治理面网关与出站代理已部署到位，配置为信任平台 CA 根；`MTLS_REQUIRE_CLIENT_CERT=true` | GW |
| R6 | 测试用 enrollment token 是一次性的（用过即失效、有有效期） | SEC |
| R7 | 原方案其余环境前提仍然适用，见 §4：治理面 `AUTH_DISABLED=false` 且显式设置 `DEPLOYMENT_ENV`；真实 Postgres（`authz_log` 可导出）；测试策略文件；宿主防火墙及回滚手段；可控 DNS；测试 MCP Server；观测（`authz_log` 导出、代理 JSON 日志、防火墙日志）；SSO 测试账号。§4“企业 CA 证书集”一行改为本节 10.2 的平台 CA 证书来源 | 按 §4 |
| R8 | §8 中标「阻塞」的对齐项按新口径关闭或重新定级（S1 已由裁定关闭；S7 已移出一期准入） | Manager |

### 10.4 验证步骤（平台 CA 链路，新增用例 PCA-01～PCA-06）

通用要求同 §5：每条记录命令、时间（UTC+8）、响应码 / 错误码、`authz_log` 行、代理日志行。证据目录与规范同 §6。

| ID | 步骤 | 预期结果 | 需留存的证据 |
|---|---|---|---|
| PCA-01 | 节点、出站代理分别用平台 CA 签发的证书与治理面做双向 TLS 握手，再调 `/gateway/egress/check`、`/gateway/mcp/check` | 握手成功；网关识别出的身份（节点 `nodeId` / 服务身份）对应的证书指纹与 SEC 登记的指纹一致；审计 actor 与租户正确 | 握手记录（如 `openssl s_client` 摘要）、证书指纹（SHA-256）、SEC 登记记录截图或导出、`authz_log` 行、代理日志的 `principal` 字段 |
| PCA-02 | 分别用 (a) 无客户端证书、(b) 自签证书、(c) 非平台 CA 签发的证书调用 `/gateway/*` 及节点接口 | 均不被识别为节点或服务身份：需要节点 / 服务身份的接口返回 401（或握手被拒）；不带 Bearer 时 `/gateway/*` 返回 401；代理用这类证书时 503 fail-closed | 三种请求的命令与响应码、治理面日志、`authz_log`（有则留）、代理日志 |
| PCA-03 | enrollment token 重放：同一 token 在用过后，(a) 由另一节点再次申请，(b) 由同一节点换一个新 CSR 再次申请 | 均被拒，不签发新证书，不改动已登记指纹；拒绝有记录。错误码以 SEC/CA 文档为准（现有登记接口对应的码为 `TOKEN_USED`、`CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`，仅作参考） | 两次请求的命令与响应、SEC 侧签发 / 登记记录（证明未签发）、指纹前后对比 |
| PCA-04 | 吊销：SEC 对某节点证书发起吊销广播，从广播时刻起持续用该证书请求（如每 5 秒一次） | 广播生效后该证书被拒（401 / 握手失败，代理 503）；其他节点不受影响。**预期生效时延需实测记录**（广播发出到首次被拒的时间差），一期判据阈值待 SEC 给出 | 广播时间、GW 收到广播的时间（如有日志）、每次请求的时间与结果、首次被拒时间、计算出的时延、`authz_log` |
| PCA-05 | 轮换：经 SEC 同意，用缩短的周期（或模拟时钟）触发「第 60 天自动轮换」；在 7 天双证并行期内交替使用新旧证书；并行期结束后再用旧证书 | 自动轮换产生新证书，私钥仍在节点本地；并行期内新旧证书都能通过，审计 actor / 租户前后一致，ENF-03、MCP-01 不中断；并行期结束后旧证书被拒。若登记模型仍是每节点单指纹（见 10.2），本用例预计失败，先按 S11 对齐 | 轮换前后证书指纹与有效期、轮换触发方式（真实 / 缩短 / 模拟，须标注）、并行期内两张证书的请求记录、并行期后旧证书被拒的记录 |
| PCA-06 | 审计与日志：对 PCA-01～05 的允许与拒绝逐条核对 | 允许和拒绝都有记录：`authz_log`（allowed、actor、`data_scope.requestId`）与代理 JSON 日志（`principal`、`requestId`、`code`）能按 `requestId` 对上；记录中能定位到证书指纹或由指纹映射出的身份。握手层直接拒绝、到不了网关的请求，以治理面 / 代理日志为准，注明“无 `authz_log` 行” | `authz_log` 导出片段、代理日志、治理面日志，与用例的对照表 |

前文 §5.4 的 TC-CA-01～07 与 CA-GW-01～05：用例意图保留，证书来源一律换成本节的平台 CA 链路；“非企业 CA”理解为“非平台 CA”；TC-CA-04 等涉及 CRL/OCSP 的部分，一期只验证 SEC 吊销广播（PCA-04）。

### 10.5 准入口径

- 人工配 PEM 或配 `MTLS_CA_FILE` **只用于开发自测**（如 `governance/scripts/mtls-live-check.mjs` 的隔离测试 CA），**不算试点准入**，产出的证据不计入 D-15。
- S1（由谁签发）一期 = 平台 CA。
- S7 / E3（企业 PKI 测试子 CA、生产企业 CA 实测）不再作为一期试点准入；企业 CA import 放二期。前文 §3 中“企业 CA mTLS 最低 E3”不再是一期准入门槛。一期平台 CA 链路的证据等级（E2 或另定）待 Manager / SEC 确认。
- 一期不测完整的企业 CRL/OCSP；吊销只测 SEC 广播（PCA-04）。

### 10.6 与 TC-GW-02 条件①的关系

TC-GW-02 条件①（D-15 的 E2/E3 和真实 mTLS principal，见 `../decisions/decision-log-2026-11-13.md` 第 335、368 行）仍未满足。其中“真实 mTLS principal”须按本节，在平台 CA 链路上完成 PCA-01、PCA-06（代理 `principal` 与 SEC 登记指纹一致）实测后才能关闭。本节只改测试依据，不关闭该条件。

### 10.7 对齐项变化（追加到 §8）

| # | 变化 |
|---|---|
| S1 | 已由 22:08 裁定关闭：一期 = 平台 CA。CRL/OCSP 端点一期不需要 |
| S7 | 移到二期（随企业 CA import），不作为一期准入 |
| S11（新增） | 平台 CA 签发接口、CSR 格式、证书有效期、吊销广播的通道与生效时延目标；以及节点登记模型能否同时登记新旧两个指纹以支持 7 天双证并行（现有 `node.certificate_fingerprint` 为单值）——阻塞 PCA-03～05 |
| S12（新增） | 出站代理 / 服务身份的证书是否也走 enrollment token 申请；GW 侧信任平台 CA 根的配置与分发方式——阻塞 PCA-01、PCA-02 |
| F6 | 节点证书 SAN / tenant 字段口径改为以平台 CA 签发规则为准（待 SEC/CA 文档确定） |

### 10.8 状态

- 本节是方案，**未执行任何实环境测试**。D-15 实测仍暂停，等 li 说环境就绪。
- 执行顺序沿用 §7；第 4 步“企业 CA”改为“平台 CA 链路（PCA-01～06，与 FLT 同窗口）”。

### 10.9 勘误（2026-11-14，TC-P1-CLOSE-GW-01）

> 只追加，前文不改。

以下各处的「SEC 登记指纹」「SEC 侧已登记指纹」等表述，应读作「平台 CA 签发流程自动登记指纹（具体执行方待 SEC/CA 文档确定）」：

- §10.2 第 1 条（节点证书）：“SEC 登记该证书指纹”；
- §10.3 R3：“SEC 侧已登记指纹”；
- §10.4 PCA-01：预期结果中的“SEC 登记的指纹”、证据中的“SEC 登记记录”；
- §10.4 PCA-03：证据中的“SEC 侧签发 / 登记记录”；
- §10.6：“代理 `principal` 与 SEC 登记指纹一致”。

依据：`../decisions/decision-log-2026-11-13.md` 第 394 行原文为“平台 CA 自动签发并登记指纹”，没有指定由 SEC 登记。§10.1 第 3 条按原文转述，不在勘误范围内。§10.2 末条“需 SEC / FLT 确认登记模型”、§10.4 PCA-05“经 SEC 同意”说的是对齐和审批，也不在勘误范围内。

### 10.10 勘误（2026-11-14，TC-P1-CLOSE-GW-01；对应 QA 复验 `../qa/gw-d15-plan-append-check-2026-11-14.md` §8 的 O1、O2）

> 只追加，前文不改。

**O1：§10.4 PCA-03 的参考错误码（第 250 行）**

第 250 行“现有登记接口对应的码为 `TOKEN_USED`、`CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`”不准确，按下面的现有代码重读。这些错误码只作对照，平台 CA 的错误码仍以 SEC/CA 文档为准。

代码位置：`governance/src/fleet-v1.ts`，`POST /api/v1/nodes`。行号以 HEAD `1fa4a3f` 为准；工作区有其他模块的未提交改动，对应行号顺延 1 行，写在括号里。

- :116（工作区 :117）：token 已绑定其他节点（`token.node_id && token.node_id !== b.id`）→ 401 `TOKEN_NODE_MISMATCH`。
- :118（工作区 :119）：`token.used && token.node_id !== b.id` → 401 `TOKEN_USED`。
- :121–122（工作区 :122–123）：token 已用过，且本次证书指纹与该节点已登记指纹不同 → 403 `CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`。
- :124（工作区 :125）：首次使用时写入 `used=true, node_id=<节点>`。

按以上逻辑，两种重放场景分开写：

| 场景 | 现有代码的实际结果 |
|---|---|
| (a) 另一节点重放已用过的 token | :124 已把 `node_id` 绑定到首个节点，:116 先命中 → **401 `TOKEN_NODE_MISMATCH`**。走不到 :118，所以不会返回 `TOKEN_USED` |
| (b1) 同一节点重放同一 token，并换了新 CSR / 新证书 | :116、:118 都不命中（`node_id` 相同）；:121–122 命中 → **403 `CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`** |
| (b2) 同一节点用同一证书重放同一 token | :116、:118、:121 都不命中，按幂等重注册**成功**，不报错（:117 注释：幂等重注册只允许同一节点 + 同一证书） |

补充：
- 按现有代码，同一节点重放同一 token **不会**返回 `TOKEN_USED`。
- 正常数据下 `TOKEN_USED`（:118）走不到：token 用过后 `node_id` 一定已绑定，其他节点会先在 :116 被拦下。
- PCA-03 的判据仍是“重放不签发新证书、不改动已登记指纹、拒绝有记录”。(b2) 在现有接口上是成功的幂等调用；平台 CA 签发接口是否同样处理，待 SEC/CA 文档确定，执行时按实际定义记录。

**O2：第 222 行与第 259 行的措辞**

这两行统一按以下口径理解：**人工配置 PEM / `MTLS_CA_FILE` 本身不构成试点准入；信任根怎么配置，待 CA 切片 CA-7 定。**

- 第 222 行列出的“仍用现有 `MTLS_CA_FILE` / `GW_EGRESS_CA_FILE` 指向平台 CA 根”只是候选配置方式之一，不代表已定，也不代表这样配置即构成准入。
- 第 259 行“只用于开发自测，不算试点准入”指人工配置本身不构成准入，并不禁止试点部署使用该配置键指向平台 CA 根。
- 两行中“待 SEC/CA 文档确定”的部分，按“待 CA 切片 CA-7 定”理解。

### 10.11 勘误（2026-11-14，TC-P1-CLOSE-GW-01；对应 QA 复验 `../qa/gw-d15-errata-check-2026-11-14.md` 的 C1 与 O-a）

> 只追加，前文不改。

**C1：更正 §10.10 O2 中的「CA-7」**

第 327 行、第 331 行中的「待 CA 切片 CA-7 定」，统一更正为：

「待 SEC/CA 文档确定（N4 adopted-decisions:47；trust-root-contract §4；实现切片编号待 Manager 与 li 定范围后另定，project-plan:131）」

「CA-7」这个编号没有出处，作废。按更正后的写法，第 327 行读作：**人工配置 PEM / `MTLS_CA_FILE` 本身不构成试点准入；信任根怎么配置，待 SEC/CA 文档确定（N4 adopted-decisions:47；trust-root-contract §4；实现切片编号待 Manager 与 li 定范围后另定，project-plan:131）。**

**O-a：补记 §10.10 O1（token 有效期前提、测试覆盖）**

- 场景 (b1)、(b2) 都以 token 仍在有效期内为前提。token 过期后，同一节点重放一律返回 **401 `TOKEN_EXPIRED`**：过期判断在 `governance/src/fleet-v1.ts` HEAD :119（工作区 :120），先于证书指纹比对 :121–122（工作区 :122–123）执行。场景 (a) 不受影响，因为 :116 更早拦截。
- 默认有效期：签发接口 `POST /api/v1/enrollment-tokens` 中 `ttlSeconds` 缺省为 3600 秒（`fleet-v1.ts` HEAD :97，工作区 :98）。调用方可以指定 `ttlSeconds`，仓库脚本多用 300–900 秒。
- 测试覆盖：
  - 异节点重放（场景 (a)，`TOKEN_NODE_MISMATCH`）目前没有测试覆盖：`governance/test` 和 `governance/scripts` 下都没有这个错误码的用例。
  - `TOKEN_EXPIRED`、`TOKEN_USED` 同样没有用例。
  - 场景 (b1)（`CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`）只在实环境检查脚本 `governance/scripts/mtls-live-check.mjs` 中出现，不属于 `governance/test` 自动化测试。
