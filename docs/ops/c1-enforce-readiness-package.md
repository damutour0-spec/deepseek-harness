# C1 Enforce 变更包：`RUNTIME_IDENTITY_MODE=enforce`（G1B-C1 / D2）

- 状态：**PREPARED / NOT RUN**（本包只做只读核对、代码判定、验收与回滚设计；**未部署、未改 `.env.prod`、未切 enforce**）
- 日期：2026-12-02（Asia/Shanghai）
- 适用 HEAD：`c46e174`（本包编写时）
- 变更编号：G1B-C1（SEC 前置 C1）/ P1-C4b（D2 分阶段 enforce）
- 变更对象：生产容器 `deploy-governance-1` 的 `RUNTIME_IDENTITY_MODE`（当前未设置 → 代码默认 `shadow`）改为 `enforce`；如镜像不含 G1-B/G1-OL 代码，需先部署含该代码的 governance 镜像
- 安全边界：**不执行生产变更、不部署、不切 enforce、不改 `.env.prod`**；生产准入仍为 **NOT ADMITTED**
- 关联：[`g1-b-endpoint-audience-registry.md`](g1-b-endpoint-audience-registry.md)、[`sec-g1-b-endpoint-audience-registry.md`](sec-g1-b-endpoint-audience-registry.md)、[`sec-g1-b-remediation-review.md`](sec-g1-b-remediation-review.md)、[`sec-g1-ol-review.md`](sec-g1-ol-review.md)、[`d2-rit-enforce-staged-plan.md`](d2-rit-enforce-staged-plan.md)、[`post-p1-open-items.md`](post-p1-open-items.md)、[`d3-change-package.md`](d3-change-package.md)、ADR-0018/0021、契约 [`phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md) §11

> **一句话结论：C1（全局 enforce）在代码上不依赖 v64/D3。** `runtimeIdentityMode()` 只读进程 env；
> D3 的 `tenant_config` 只登记了 `market.subscription.required`，PEP 从不查该表。
> **但按当前 HEAD 构建镜像部署 C1 时，容器入口会自动应用待执行的 v64（部署耦合，不是功能依赖）**；
> 若 Human 要求 D2 S1 的「按租户/按 Tool 局部 enforce」，才需要给 D3 表新增键与新测试（当前未实现）。

---

## 0. 结论与决策摘要

| # | 结论 | 依据 |
|---|---|---|
| 1 | C1 的功能开关是**进程级 env**，不是 DB 配置；`enforce` 不需要任何迁移 | `governance/src/runtime-identity/pep.ts:63-67`；`pep.ts:432-608` |
| 2 | `RUNTIME_IDENTITY_MODE` **不是** D3 已登记键；D3 当前唯一键是 `market.subscription.required` | `governance/src/config/tenant-config.ts:37`、`:87-95` |
| 3 | v64 只建 `tenant_config` 表，不改任何 runtime-identity/PEP 表或代码行为 | `governance/db/migration-v64-p1-tenant-config.sql`；`governance/db/migrations.mjs:173` |
| 4 | 但部署当前 HEAD 的镜像会触发 `migrate-and-start` 自动迁移，**v64 会作为部署副产物被应用** | `governance/scripts/migrate-and-start.mjs:1-7`；`migrate-up.mjs:44-77` |
| 5 | 因此 C1 与 D3 的 **AP-1 部署**是同一动作的两个授权维度；D3 的 **AP-2 覆盖行写入**仍完全独立 | 本文件 §7；[`d3-change-package.md`](d3-change-package.md) §6 |
| 6 | 当前实现**没有**按租户/Tool 的 enforce 覆盖；D2 的 S1 局部 enforce 需新增 `tenant_config` 键、解析接线与测试 | `tenant-config.ts:37`；`d2-rit-enforce-staged-plan.md` §3 |
| 7 | enforce 只改**路由级 PEP** 的拒绝/折叠；纯 Bearer RIT 的全局受众门在 shadow 下本来就 fail-closed | `global-runtime-auth.ts:75-130`；`pep.ts:537-574` |
| 8 | 四眼（Listing/Grant 审批）走 human SSO + PDP，不调用 `authorizeRuntimeOperation`，**不受 C1 影响** | `governance/src/sec-approvals.ts:1054-1098`；本文件 §3.4 |
| 9 | 生产节点 RIT 已在用（`scope=qms.tool.invoke,mkt.session.read`，QMS `tokenSource=rit`），是 C1 的主要正向条件 | `post-p1-execution-evidence.md` §11.2；`node-task-0005` |
| 10 | 生产 `runtime.resolve` 仍缺 `knowledge.retrieve`/`context.resolve` scope 与 resolve 受众 token；C1 不会让它可用，只会把错误从 401 折叠改为精确拒绝 | 本文件 §2.6、§5 组 C |

---

## 1. 变更定义

### 1.1 变什么

| 对象 | 当前（2026-12-01 只读基线） | 目标 | 是否本包执行 |
|---|---|---|---|
| `deploy-governance-1` 镜像 | `sha256:1e01f243…`；文档状态「G1-B 未部署」 | 含 G1-B（`b3a3b5d`）与 G1-OL（`2c73c65`）的镜像 | **否**（属部署窗口，AP-C1-1） |
| `.env.prod` | `RUNTIME_IDENTITY_MODE` 未设置（长度/ sha `044eb636…`，46 行） | 增加一行 `RUNTIME_IDENTITY_MODE=enforce` | **否**（AP-C1-2） |
| 容器 env | 未设置 → 代码默认 `shadow` | `enforce` | **否** |
| 数据库 schema | 69 条迁移，无 v64 | 若镜像含 v64 则 +1 条（见 §7） | **否** |
| 其他开关 | `AUTH_DISABLED` 非 true；`RUNTIME_IDENTITY_LEGACY_JWT` 未设置（默认 `deny`）；`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未设置；`MARKET_*`/`KNOWLEDGE_RELEVANCE_*` 未设置 | **全部不变** | — |

**业务开关只有一个**：`RUNTIME_IDENTITY_MODE=enforce`。它不改变 TLS/mTLS、PDP、市场链、审批链、知识/上下文配置键，也不新增数据库写入路径。
但**前提是镜像已含 G1-B 代码**；若当前镜像不含（文档状态称未部署，需 preflight 核实），则还需一次镜像部署（AP-C1-1），该部署会走 `migrate-and-start`（见 §7）。

### 1.2 明确不改

- `MTLS_REQUIRE_CLIENT_CERT`、`tlsServerOptions`、Caddy 证书/指纹转发；
- `RUNTIME_IDENTITY_LEGACY_JWT`（保持 `deny`；不得为「让老客户端能用」而改 `allow`）；
- `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`（必须保持未设置；break-glass 不得常开）；
- `AUTH_DISABLED`（生产必须非 `true`）；
- `MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED` / `MARKET_APPLICATION_ENABLED` / `MARKET_SUBSCRIPTION_REQUIRED` / `KNOWLEDGE_RELEVANCE_*`；
- 任何 `tenant_config` 覆盖行（属 D3 AP-2，另授权）；
- 迁移脚本、PDP 策略、Session/Grant/审批数据。

### 1.3 执行人与授权

| 角色 | 责任 | 本包状态 |
|---|---|---|
| Human（业务/生产负责人） | 批准窗口、范围、回滚责任人；签署 AC7/AC8 验收 | **未授权** |
| SEC | 复核 G1-B/G1-OL 残余与 C1/C4 前置；签核可进入 enforce | **CONDITIONAL**（见 §8） |
| Ops/发布负责人（操作人） | 备份、部署/改 env、重建容器、执行验证命令 | 待指定 |
| 见证人（第二人） | 记录窗口 ID、命令、输出、sha；确认双人规则 | 待指定 |
| QA | 独立复核 AC7/AC8 证据、测试矩阵结果 | 待指定 |
| Manager | 集成与关窗；不替代 Human 的生产授权 | 待指定 |

双人规则：操作人 + 见证人；所有命令与输出留痕；`EAAGP_SUDO_PW` 只经密码库注入，不写命令行/日志。

---

## 2. 路由、策略与影响对象

### 2.1 路由级 PEP 调用点（代码事实）

`authorizeRuntimeOperation` 只在以下 5 个文件/6 个路由调用（`grep` 全仓库确认）：

| # | 端点 | 方法 | 注册/调用位置 | 所需受众 | scope 预检 | `requireIdentity` | enforce 下的关键行为 |
|---|---|---|---|---|---|---|---|
| 1 | `/api/v1/runtime/resolve` | POST | `delivery/runtime-resolve.ts:682`、声明 `:1054` | `eaagp-runtime-resolve` | `KNOWLEDGE_SEARCH` → `knowledge.retrieve`；否则 `context.resolve` | `true` | 无 RIT / 错误受众 / scope 不足 / 会话绑定失败 → 401/403/409；不再折叠 |
| 2 | `/gateway/mcp/check` | POST | `gateway.ts:686`、声明 `:397` | `eaagp-gateway` | `requiredAnyScope`：`erp.tool.invoke`、`qms.tool.invoke`、`knowledge.retrieve`、`context.resolve` 任一 | 默认 `true` | 无 RIT → 401 `RUNTIME_IDENTITY_REQUIRED`；scope 不含四者之一 → 403 |
| 3 | `/api/v1/integrations/erp/mcp` | POST | `integrations/erp-mcp-http.ts:318`、声明 `:222` | `eaagp-gateway` | `tools/call` → `erp.tool.invoke`；`initialize`/`tools/list`/`ping` → 无 | `toolCall`（仅 tools/call） | `tools/call` 无 RIT → 401；非工具方法不因 enforce 被拒（仍校验 human/legacy 规则） |
| 4 | `/api/v1/integrations/qms/mcp` | POST | `integrations/qms-mcp-http.ts:508`、声明 `:453` | `eaagp-gateway` | `tools/call` → `qms.tool.invoke`；非工具方法 → 无 | `toolCall` | 同上；QMS 是生产节点当前唯一实际使用的 MCP |
| 5 | `/api/v1/nodes/:id/heartbeat` | POST | `fleet-v1.ts:593`、声明 `:427` | `eaagp-gateway` | 无（仅身份 + nodeId 一致） | `true` | 无 RIT（含仅 mTLS）→ 401；nodeId 不一致 → 409 |
| 6 | `/api/v1/runtime-instances/:id/heartbeat` | POST | `fleet-v1.ts:684`、声明 `:435` | `eaagp-gateway` | 无（仅身份 + 实例归属） | `true` | 同上；实例不属于该 node → 409 |

### 2.2 受众注册表（冻结）

`governance/src/runtime-identity/audience-registry.ts:68-117`：

| 注册表 id | 端点 | 受众 |
|---|---|---|
| `runtime.resolve` | `POST /api/v1/runtime/resolve` | `eaagp-runtime-resolve` |
| `gateway.mcp.check` | `POST /gateway/mcp/check` | `eaagp-gateway` |
| `erp.mcp` | `POST /api/v1/integrations/erp/mcp` | `eaagp-gateway` |
| `qms.mcp` | `POST /api/v1/integrations/qms/mcp` | `eaagp-gateway` |
| `fleet.node.heartbeat` | `POST /api/v1/nodes/:id/heartbeat` | `eaagp-gateway` |
| `fleet.runtime-instance.heartbeat` | `POST /api/v1/runtime-instances/:id/heartbeat` | `eaagp-gateway` |
| （未登记端点） | `*` | `eaagp-gateway`（默认策略） |

启动断言 `assertEndpointAudienceRegistry()` 在路由全部注册后执行；注册表/声明缺失、多余、受众不一致、无 `hasRoute()` 等任一情况 → **启动失败**（`audience-registry.ts:333-399`；`index.ts:207`）。

**边界**：受众是「端点—令牌绑定」，不是权限边界；权限仍由 scope + session binding + PDP 决定（契约 §11.6 L1/L2）。ERP/QMS 共用 `eaagp-gateway` 受众，彼此靠 scope + PDP 区分，不靠受众隔离。

### 2.3 shadow vs enforce 的行为变化

| 场景 | shadow（当前默认） | enforce（目标） |
|---|---|---|
| 纯 Bearer RIT，受众错误（全局门） | **401 AUDIENCE_MISMATCH**（全局门本来就不折叠） | 同左（无变化） |
| 纯 Bearer RIT，受众正确，但 scope / 会话绑定 / 租户声明失败 | 路由 PEP 折叠为 `allowed=true`；但 `req.auth` 仍是全局门已验签的 RIT 身份，后续可能按该身份放行（**shadow 绕过点**）；resolve 随后 401 `RUNTIME_IDENTITY_REQUIRED` | 按域返回 401/403/409；resolve 不再被折叠成 401 |
| 无 Bearer（纯 mTLS 节点/服务） | 路由 PEP 放行（`identity=null`），依赖后续 PDP/`req.auth` | 要求 RIT 的路由（心跳、gateway、resolve、MCP tools/call）→ 401 `RUNTIME_IDENTITY_REQUIRED` |
| human JWT 用作运行身份 | **401 `RUNTIME_LEGACY_JWT_FORBIDDEN`**（`RUNTIME_IDENTITY_LEGACY_JWT` 默认 `deny`，与 mode 无关） | 同左（无变化） |
| 受众拒绝审计 | 写 `details.shadowFolded=true` 的 DENY（G1-OL 后同入口） | 写 `shadowFolded=false` 的 DENY；审计失败 → 503（RI-12） |

> 注意：`runtimeIdentityMode()` 对非法值（拼写错误、空串）**回退 `shadow`**，不是报错（`pep.ts:63-67`）。
> 因此「以为切了 enforce、实际仍是 shadow」是真实误放风险，必须用容器 `printenv` 与启动前断言核对（§9）。
> 另外 `off` 与 `shadow` 在本 PEP 中的放行/折叠行为相同（只有审计里的 `mode` 值不同），不要把 `off` 当作「更彻底的回滚」——首选回滚是恢复 `shadow`/删除该行。

### 2.4 mTLS 分支（关键）

`global-runtime-auth.ts:47-68` 的顺序是：公开路径 → `AUTH_DISABLED` → **客户端证书（mTLS）** → 纯 Bearer RIT → human token。

- 只要请求带「已登记节点证书指纹」或受信代理 `X-Client-Cert-Fingerprint`，全局门在 mTLS 分支直接 `return`，
  **不会进入纯 Bearer 受众门**；该流量仍会到达路由，再由路由级 `authorizeRuntimeOperation` 校验受众/scope/会话。
- `tlsServerOptions()` 实际为 `requestCert:true, rejectUnauthorized:false`（`governance/src/tls.ts:4-14`）：
  TLS 层**请求但不强制**客户端证书（浏览器 SSO 不持证书）；因此生产同时存在 mTLS 与纯 Bearer 两种流量形态。
- 因此 **C1 的 enforce 是 mTLS 流量受众/身份隔离真正生效的前提**（SEC M1 / 风险 R3）：
  - shadow：mTLS + 任意受众 RIT → 路由级受众拒绝被折叠，请求以 mTLS 节点身份继续；
  - enforce：路由级受众不匹配 → 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`（`shadowFolded=false`）；
  - 纯 mTLS、无 RIT 的心跳/工具调用 → 401 `RUNTIME_IDENTITY_REQUIRED`。
- C1 **不改变** mTLS 分支本身，也不把「纯 Bearer 已打通」扩大为「mTLS 可跳过受众」。

### 2.5 RIT 签发、受众与 scope 的当前约束

| 项 | 现状/约束 | 证据 |
|---|---|---|
| 签发 | 节点用已 enrolled 的 mTLS 证书换 RIT；签发端点 `POST /api/v1/runtime/identity/token` | `p1-19-node-rit-client.md` §1；`runtime-identity/routes.ts` |
| 签名密钥 | 生产已配置 `RUNTIME_IDENTITY_PRIVATE_KEY_FILE` + `RUNTIME_IDENTITY_KEY_PURPOSE=runtime-identity`；私钥仅在 `/opt/eaagp/.runtime/security` | `2026-11-27-rit-key-provision.md` |
| 生产节点 RIT | `scope=qms.tool.invoke,mkt.session.read`；QMS MCP `tokenSource=rit`；心跳带 RIT | `post-p1-execution-evidence.md` §11.2 |
| 节点受众 | node-agent `RIT_AUDIENCE` 默认 `eaagp-gateway`（`node-agent/rit.mjs:34`）；当前无节点请求 resolve 受众 | `node-agent/rit.mjs` |
| 节点 TTL | 生产 `RIT_TTL_SECONDS=1800`，`RIT_REFRESH_BEFORE_SECONDS=60`；spawn 要求剩余 ≥120s | `node-task-0005-rit-node-package.md` §4；`node-agent/rit.mjs` |
| legacy 回退 | `RIT_LEGACY_FALLBACK` 默认为关；无 RIT 时 ERP/QMS/gateway 槽位 fail-closed | `node-agent/rit.mjs`；`gateway-token.mjs` |
| 节点 RIT 刷新 | 后台 `ritProvider.pulse()`；失败退避，过期不续用 | `node-agent/node-agent.mjs` P1-19 |

### 2.6 影响对象（按业务面）

| 面 | 是否受影响 | 说明 |
|---|---|---|
| 生产节点 `node.win.1` 心跳 | 预期不受影响（带 RIT） | `POST /api/v1/nodes/:id/heartbeat`、`/runtime-instances/:id/heartbeat`；若 RIT 不可用 → 401（见 §5 组 C） |
| 节点 resident（离线心跳） | 预期不受影响 | `node-agent/resident.mjs` 在 RIT enforce 下带 RIT；需在 preflight 确认 resident 版本/配置 |
| DSH 子进程工具调用（gateway/ERP/QMS） | 预期不受影响（当前 QMS 有用量） | RIT 在 spawn 时注入三槽位；长任务跨越 TTL 会先在**全局门** 401（shadow 下同样如此，不是 C1 新增）；C1 新增的是路由级 scope 拒绝 |
| QMS MCP | 预期不受影响 | `qms.tool.invoke` 在节点 RIT scope 内 |
| ERP MCP | 生产无流量 | D1-C 已停用节点 ERP MCP；enforce 不改变（仍 disabled） |
| `POST /api/v1/runtime/resolve` | **仍不可用（既有缺口）** | 节点 scope 无 `knowledge.retrieve`/`context.resolve`，且 node RIT 受众为 gateway；C1 不会修复，只会让错误码更精确 |
| Console / 四眼审批 / Listing / Grant 审批 | **不受影响** | 走 human SSO + PDP；`sec-approvals.ts` 不引用 runtime-identity/PEP；见 §3.4 |
| 其他 human 控制台 API | 不受影响 | 全局门 human 分支逐字未变（`global-runtime-auth.ts:132-151`） |
| 审计面 | 写更多 DENY 证据 | enforce 下同一入口写 `shadowFolded=false`；审计存储故障 → 503（fail-closed） |

---

## 3. Shadow 证据摘要

### 3.1 G1-B（端点受众注册表）

| 套件/范围 | 结果 | 说明 |
|---|---|---|
| `g1b-endpoint-audience-registry.test.mjs` | 11/11 | 注册表内容、默认策略、规范化、启动漂移断言、声明冲突 |
| `p1-runtime-resolve.test.mjs` | 35/35 | AC1 生产门 200、AC2 门处 401、编码变体、尾斜杠 fail-closed、shadow 审计 |
| `p17-rit-pep.test.mjs` | 15/15 | RI-03（resolve token → gateway 401）；RI-03b（→ ERP 401 + DENY） |
| `p1-7b-bearer-rit.test.mjs` | 17/17（G1-OL 后） | 生产装配：跨受众 401、未登记端点默认 gateway、human 路径不变 |
| `p1-16-qms-mcp-http.test.mjs` | 19/19 | resolve token 打 QMS → 401 AUDIENCE_MISMATCH + DENY 审计 |
| `tsc --noEmit` | 0 error | 全量类型检查 |

### 3.2 G1-OL（受众拒绝审计整改）

| 套件/范围 | 结果 | 说明 |
|---|---|---|
| `g1b-audit-input-bounds` | 8/8 | 未路由 resource 常量、URL/query 截断与脱敏、requestId tag、O-5 范围 |
| `g1b-audit-denial-correlation` | 10/10 | L3 正/负例、越界 aud、O-1 顺序、O-5 窗口、O-6 标记 |
| `g1b-o7-max-param-length` | 2/2 | 414 在路由器层、应用层无法审计（NOT POSSIBLE 边界） |
| `g1b-hasroute-failclosed` | 4/4 | 无 `hasRoute`/非函数/抛异常 → 启动失败（fail-closed） |
| SEC 独立复评 [`sec-g1-ol-review.md`](sec-g1-ol-review.md) | **PASS** | L3/O-1/O-5/O-6 关闭；O-7 以「应用层 NOT POSSIBLE」关闭；无 High/Critical；残余 R-1…R-10 |

### 3.3 生产 shadow 观测（只读，历史）

| 项 | 值 | 来源 |
|---|---|---|
| `RUNTIME_IDENTITY_MODE` | 未设置（代码默认 shadow） | `2026-12-01-d3-pg-readonly-baseline.md` §3.4；`four-eye-sso-readiness.md` |
| RIT 签发 | `runtime.identity.issue` PERMIT，`runtime:node:node.win.1`，scope `qms.tool.invoke,mkt.session.read` | `2026-11-27-rit-key-provision.md` |
| 心跳审计 | `runtime.node.heartbeat` / `runtime.instance.heartbeat` 各 99 次 PERMIT（截至 2026-11-27T02:03Z） | 同上 |
| 节点 RIT | `scope=qms.tool.invoke,mkt.session.read`；QMS `tokenSource=rit` | `post-p1-execution-evidence.md` §11.2 |
| 生产准入 | **CONDITIONAL / NOT ADMITTED**；C1/C4 NOT RUN | `sec-g1-b-remediation-review.md` §12.4、`sec-g1-ol-review.md` §9 |

> 上述为**历史只读观测**，不证明当前窗口的 RIT 健康；窗口前必须重新采集（§9）。

### 3.4 四眼为什么不受影响（代码级）

| 检查 | 事实 |
|---|---|
| 路由是否调用 `authorizeRuntimeOperation`？ | 否。SEC 审批路由（`GET/POST /api/v1/approvals`、`/:id/decision-nonce`、`/:id/decide`、`/:id/withdraw`）在 `sec-approvals.ts:1054-1098`，全文无 runtime-identity/PEP 引用 |
| 是否受 `RUNTIME_IDENTITY_MODE` 影响？ | 否。审批走 human token + 既有 PDP/租户校验（`approvalContextFromRequest`、`route()`）；全局门 human 分支逐字未变 |
| 是否受受众注册表影响？ | 否。未登记端点默认 `eaagp-gateway`，只对「形状像 RIT」的 Bearer 生效；human token 不走该分支 |
| 部署重启是否影响审批？ | 重启不影响 DB 中的审批/投票；窗口内不重建 DB、不改 TTL。四眼窗口应与 C1 窗口**分开**，避免把重启/健康检查误记为四眼失败 |
| 历史结论 | `sec-g1-ol-review.md` §7：「四眼真实窗口不依赖 G1-OL」；本包进一步确认也不依赖 C1 |

### 3.5 证据缺口（必须标 NOT RUN）

- 生产 enforce 的 AC7/AC8：**NOT RUN**；
- 真机 mTLS-only（无 RIT）拒绝路径：**NOT RUN**（需受控节点证书/测试节点）；
- 长任务跨 RIT TTL 的误拒观测：**NOT RUN**；
- 生产 `runtime.resolve` 端到端（RIT + Session）：**NOT RUN**（scope/受众缺口）；
- 四眼真实双人投票：**NOT RUN**（独立事项）。

---

## 4. AC7 / AC8 验收标准

### 4.1 AC7：生产边界（对应 G1-B AC7 / G1B-C4）

| ID | 检查 | 期望 | 证据 |
|---|---|---|---|
| C1-AC7-01 | 授权记录 | 变更单含窗口 ID、范围（仅 `RUNTIME_IDENTITY_MODE`）、操作人/见证人/回滚责任人、Human 签署 | 工单/变更单 |
| C1-AC7-02 | 变更前基线 | `.env.prod` sha/行数、容器 env（仅列关键变量）、镜像 digest/created、healthz、RIT/心跳审计计数 | 命令输出（脱敏） |
| C1-AC7-03 | 镜像含 G1-B/G1-OL | `/app/dist/runtime-identity/audience-registry.js` 存在；启动无注册表断言错误；记录镜像 digest 与源提交 | `docker exec ... test -s`；`docker logs` |
| C1-AC7-04 | env 变更最小 | `.env.prod` 仅新增/修改 `RUNTIME_IDENTITY_MODE=enforce` 一行；sha 前后 diff 仅此一行；无 `AUTH_DISABLED=true`、无 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` | `diff`/`sha256sum`；`grep -c` |
| C1-AC7-05 | 容器生效 | 容器 `running`、`RestartCount=0`；`printenv RUNTIME_IDENTITY_MODE` = `enforce`；`printenv RUNTIME_IDENTITY_LEGACY_JWT` 为空或 `deny` | `docker inspect -f`；`docker exec printenv` |
| C1-AC7-06 | 健康 | `/healthz` = 200（连续 3 次，间隔 5s）；无启动断言/迁移错误 | curl + logs |
| C1-AC7-07 | 正向路径 | 节点带 RIT：两个心跳 200；QMS `tools/call` 200；gateway `/gateway/mcp/check` 200；审计为 PERMIT | 请求/响应 + SQL |
| C1-AC7-08 | 负向路径 | mTLS 无 RIT 心跳/gateway → 401 `RUNTIME_IDENTITY_REQUIRED`；mTLS + 错误受众 → 401 `AUDIENCE_MISMATCH`；mTLS + scope 不足 → 403 `SCOPE_DENIED`；纯 Bearer 跨受众 → 401（全局门）；human JWT → 401 `LEGACY_JWT_FORBIDDEN`；无凭据 → 401 `unauthorized` | §5 矩阵 |
| C1-AC7-09 | mTLS-only 拒绝 | 携带已登记节点证书、无 RIT 的心跳/工具调用 → 401（不再折叠） | 受控节点/测试证书；记录证书指纹不写私钥 |
| C1-AC7-10 | 审计证据 | DENY/PERMIT 行含 actor 六字段（可用时）、`reason_code`、`requestIdTag`、`shadowFolded=false`；无 token/密钥明文；行数有界 | `runtime_audit_event` SQL |
| C1-AC7-11 | 四眼/控制台不受影响 | 用 human SSO 只读访问 `/api/v1/approvals`、Listing/Grant 读页 → 200，无 `RUNTIME_IDENTITY_REQUIRED`；无审批/投票写入 | 只读请求 + 响应 |
| C1-AC7-12 | 无副作用 | `MARKET_*`/`KNOWLEDGE_RELEVANCE_*`/`AUTH_DISABLED` 未变；`tenant_config` 行数未变（若 v64 被应用，仍为 0 行）；`schema_migrations` 只按部署预期 +1 | SQL + diff |

**AC7 PASS**：C1-AC7-01…12 全部满足，且无未解释的 401/403/5xx 增长。任一负向用例被放行 → **FAIL**（不得进入 enforce）。

### 4.2 AC8：回滚（对应 G1-B AC8）

| ID | 检查 | 期望 | 证据 |
|---|---|---|---|
| C1-AC8-01 | 回滚触发条件 | 见 §6.5；由 Human/值班 Ops 确认 | 事件记录 |
| C1-AC8-02 | 回滚前留证 | 当前 `.env.prod` sha、容器 env、healthz、审计计数 | 命令输出 |
| C1-AC8-03 | 恢复 env | 用变更前备份恢复 `.env.prod`（逐字节），或删除 `RUNTIME_IDENTITY_MODE` 行；sha = 基线 | `sha256sum`；`cmp` |
| C1-AC8-04 | 重建容器 | `docker compose ... up -d --no-deps governance`；容器 running、`RestartCount=0` | `docker inspect` |
| C1-AC8-05 | 模式回退 | `printenv RUNTIME_IDENTITY_MODE` 为空；代码默认 shadow | `docker exec printenv` |
| C1-AC8-06 | 行为回退 | mTLS 无 RIT 心跳恢复 200（shadow 折叠）；带 RIT 仍 200；错误受众仍 401（全局门不变），mTLS 受众拒绝审计 `shadowFolded=true` | §5 矩阵复跑 |
| C1-AC8-07 | 无 DB 回退 | C1 本身无迁移；不删表、不改 `schema_migrations`；若同窗口应用了 v64，保留表（D3 另管） | SQL |
| C1-AC8-08 | 耗时与影响 | 记录回滚开始/结束、healthz 恢复时间、恢复后 5 分钟错误率；目标 ≤15 分钟 | 时间线 + 指标 |

**AC8 PASS**：C1-AC8-01…08 全部满足；回滚后不残留 `enforce`；不因回滚删除审批/审计/业务数据。**回滚演练（非生产）** 优先于生产实操；生产只在真实回滚时执行并记录。

### 4.3 判定

| 结论 | 条件 |
|---|---|
| **PASS** | AC7 全绿 + AC8 演练/实操通过 + SEC 复核接受 + 无 P1/P2 事故 |
| **CONDITIONAL** | 正向路径通过，但存在已知缺口（如 runtime.resolve 不可用）且 Human/SEC 书面接受 |
| **FAIL / 回滚** | 任一负向用例被放行、审计缺失、四眼/控制台被误拒、无 RIT 的生产客户端大面积 401、healthz 不稳定 |
| **BLOCKED** | 无法取得授权/窗口/备份/回滚责任人，或 preflight 与基线不符 |

---

## 5. 正/负/误拒测试矩阵

> **请求路径决定 C1 差异在哪**：所有受保护请求先过全局 `onRequest` 门（公开路径 / mTLS / 纯 Bearer RIT / human token）。
> 无任何凭据且无客户端证书的请求在**全局门**就 `401 unauthorized`，根本到不了路由 PEP；纯 Bearer 的签名/过期/撤销/受众错误也在**全局门** 401。
> 因此 C1 的 enforce 差异只发生在：
> 1. **mTLS 流量**（带证书，全局门提前 return）到达路由 PEP 后的身份/受众/scope/会话判定；
> 2. **纯 Bearer RIT 已通过全局门**（签名/受众/过期/撤销均 OK），但在路由级 scope/会话/租户预检失败（shadow 会折叠，`req.auth` 仍是 RIT）。
>
> 环境：先在生产只读基线（shadow）跑一遍作为对照，再在 enforce 窗口复跑；生产不可执行的用例（真机 mTLS、长任务）在测试节点/本地装配执行，并明确标 `LAB`。
> 所有负向用例必须确认 **HTTP 状态 + 错误码 + 审计行** 三者一致；只看到 401 不足以证明是预期原因。

### 组 A：正向（必须放行）

| ID | 条件/请求 | enforce 期望 | shadow 对照 | 备注 |
|---|---|---|---|---|
| A1 | 节点 RIT（aud=gateway，scope 含 `qms.tool.invoke`）→ `POST /api/v1/nodes/node.win.1/heartbeat` | 200；审计 `PERMIT` | 200 | 生产主路径 |
| A2 | 同上 → `POST /api/v1/runtime-instances/<id>/heartbeat` | 200；`PERMIT` | 200 | 实例归属一致 |
| A3 | 节点 RIT → QMS `tools/call`（`qms.tool.invoke`） | 200；`PERMIT` | 200 | QMS 当前唯一 MCP 用量 |
| A4 | 节点 RIT（scope 含四者之一）→ `/gateway/mcp/check` | 200 | 200 | DSH 子进程工具门 |
| A5 | 节点 RIT → ERP `tools/call` | 200（若 ERP 启用；生产 disabled 则 `LAB`） | 200 | 生产无流量 |
| A6 | human SSO → `GET /api/v1/approvals`、Listing/Grant 读 | 200 | 200 | 四眼窗口不受影响 |

### 组 B0：全局门基线（与 mode 无关，必须保持）

| ID | 条件/请求 | enforce 期望 | shadow 对照 | 说明 |
|---|---|---|---|---|
| B0-1 | 无 Authorization、无客户端证书 → 任意受保护路由 | 401 `unauthorized` | 同左 | 全局门 human 分支；**到不了路由 PEP** |
| B0-2 | 无效 human JWT → 任意受保护路由 | 401 `unauthorized` | 同左 | 全局门 |
| B0-3 | 纯 Bearer resolve 受众 token → `/gateway/mcp/check` | 401 `AUDIENCE_MISMATCH` | 同左 | 全局门按注册表选 gateway 受众 |
| B0-4 | 纯 Bearer gateway 受众 token → `/api/v1/runtime/resolve` | 401 `AUDIENCE_MISMATCH` | 同左 | 同上 |
| B0-5 | 纯 Bearer 过期 RIT → 心跳 | 401 `RUNTIME_IDENTITY_EXPIRED` | 同左 | 全局门验签即失败 |
| B0-6 | 纯 Bearer 已撤销 RIT → 心跳 | 401 `RUNTIME_IDENTITY_REVOKED` | 同左 | 全局门 |
| B0-7 | 纯 Bearer 未知 kid / 坏签名 | 401 `RUNTIME_KEY_UNKNOWN` / `RUNTIME_IDENTITY_INVALID` | 同左 | 全局门 |
| B0-8 | 纯 Bearer node RIT 的 tenant 与 enrolled node 不一致 | 403 `RUNTIME_IDENTITY_TENANT_MISMATCH` | 同左 | 全局门防御纵深 |
| B0-9 | 有效 human JWT → 心跳 / 工具门 | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | 同左 | 路由 PEP 的 legacy 策略，与 mode 无关 |

### 组 B：C1 差异（mTLS 或已过全局门的路由级失败）

| ID | 条件/请求 | enforce 期望 | shadow 对照 | 审计/说明 |
|---|---|---|---|---|
| B1 | mTLS 节点证书、无 RIT → 心跳 | 401 `RUNTIME_IDENTITY_REQUIRED` | 200（mTLS 身份放行） | DENY；C1 核心差异 |
| B2 | 同上 → `/gateway/mcp/check` | 401 `RUNTIME_IDENTITY_REQUIRED` | 200（折叠） | DENY |
| B3 | 同上 → QMS `tools/call` | 401 `RUNTIME_IDENTITY_REQUIRED` | 200（折叠后继续；可能被后续门拒） | DENY |
| B4 | 同上 → ERP `tools/call` | 401 `RUNTIME_IDENTITY_REQUIRED` | 同上；生产 disabled，`LAB` | DENY |
| B5 | mTLS、无 RIT → `POST /api/v1/runtime/resolve` | 401 `RUNTIME_IDENTITY_REQUIRED` | 401（折叠后 identity=null，路由再拒） | 行为同为 401，原因不同 |
| B6 | mTLS + 过期 RIT → 心跳 | 401 `RUNTIME_IDENTITY_EXPIRED` | 200（折叠） | DENY；mTLS 分支不验 RIT |
| B7 | mTLS + resolve 受众 RIT → `/gateway/mcp/check` | 401 `AUDIENCE_MISMATCH` | 200（折叠；以证书节点身份继续） | DENY；C1 才强制 |
| B8 | mTLS + 缺 `qms.tool.invoke` 的 RIT → QMS `tools/call` | 403 `RUNTIME_IDENTITY_SCOPE_DENIED` | 200（折叠；后续可能按节点身份继续） | DENY |
| B9 | mTLS + RIT 的 nodeId 与目标不一致 → 心跳 | 409 `RUNTIME_DELEGATION_MISMATCH` | 409（有效身份时同样校验） | 与 mode 无关 |
| B10 | 纯 Bearer **有效** RIT（aud=gateway）缺 `qms.tool.invoke` → QMS `tools/call` | 403 `RUNTIME_IDENTITY_SCOPE_DENIED` | 200（全局门只验身份；路由折叠后 `req.auth` 仍是 RIT，后续可能放行） | **shadow 绕过点**；C1 关闭 |
| B11 | 纯 Bearer **有效** RIT + Session 已终止 → resolve | 409 `RT_SESSION_NOT_ACTIVE`（投影） | 401 `RUNTIME_IDENTITY_REQUIRED`（折叠后 identity=null） | `LAB`/测试 PG |
| B12 | mTLS + RIT 的 tenant 与证书节点 tenant 不一致 → 心跳 | 409/403（按实际校验；记录） | 可能折叠/后续拒绝 | **LAB 验证**；不得据此声称跨租户已阻断 |
| B13 | 审计存储不可用 + 受众拒绝 → 任意受保护路由 | 503 `RUNTIME_AUDIT_UNAVAILABLE`（RI-12） | 折叠；审计失败不改变折叠 | 单测/故障注入；**不得**在生产制造 |

### 组 C：误拒风险（必须实测/书面接受）

| ID | 场景 | enforce 结果 | 判定 | 处置 |
|---|---|---|---|---|
| C1-FR-01 | DSH 长任务超过 RIT 剩余寿命（TTL 1800s；spawn 要求 ≥120s） | `/gateway/mcp/check` 401（**全局门**验签失败） | **既有风险，非 C1 新增**（shadow 下同样 401） | 评估任务最长时长；必要时提高 TTL（≤3600）或缩短任务/刷新注入；不要计入 C1 误拒 |
| C1-FR-02 | 节点 RIT 刷新失败/退避期间 token 过期 | 心跳 401（mTLS + 无效 RIT） | **C1 新增误拒**（shadow 下 mTLS 仍可心跳） | 监控 RIT phase/failures；节点重启/网络恢复；回滚触发条件 |
| C1-FR-03 | 节点/治理面时钟偏移 > 60s | 纯 Bearer：全局门 401（两模式相同）；mTLS+RIT：enforce 路由级 401 | 部分为 C1 新增（mTLS 路径） | 窗口前 NTP 校验；记录偏移 |
| C1-FR-04 | resident 或旧节点包未启用 RIT | 心跳 401（mTLS） | **C1 新增误拒**（shadow 下 mTLS 心跳 200） | preflight 清点所有节点包/`RUNTIME_IDENTITY_ENABLED`；先升级 |
| C1-FR-05 | `RUNTIME_IDENTITY_MODE` 拼写错误/空串 | **回退 shadow（放行）** | **误放**，不是误拒 | `printenv` 精确值；启动断言/配置检查；禁止用 `ENFORCE`/`enforce ` 等变体 |
| C1-FR-06 | `RUNTIME_IDENTITY_LEGACY_JWT` 被误设 `allow` | human JWT 被当 legacy 身份放行 | **误放**（安全） | preflight `grep`/`printenv`；移除该行 |
| C1-FR-07 | `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=true` | 管理 JWT 可签发 RIT | **误放**（break-glass） | preflight 确认未设置；SEC I5 残余 |
| C1-FR-08 | 节点 RIT 无 `knowledge.retrieve`/`context.resolve`，且受众为 gateway → resolve | 401/403（enforce 更精确） | **已知缺口**，C1 前已存在 | 明示不把 resolve 纳入 C1 正向验收；需另立卡（scope + resolve 受众） |
| C1-FR-09 | `POST /api/v1/runtime/resolve` 用 mTLS + gateway 受众 RIT | 401 `AUDIENCE_MISMATCH` | 真实拒绝（设计如此） | 不豁免；节点必须取 resolve 受众 token |
| C1-FR-10 | 多副本/负载均衡下不同实例 env 不一致 | 部分请求 200、部分 401 | **C1 新增误拒**（mTLS 路径） | 所有副本同一镜像/env；滚动发布时逐副本核对 |

### 组 D：误放防线（必须永远拒绝）

| ID | 攻击/错误 | 期望 |
|---|---|---|
| D1 | 过期/撤销/错误签名 RIT 仍被放行 | **不得发生**；必须 401 |
| D2 | resolve token 重放到 gateway/ERP/QMS | **不得发生**；必须 401 AUDIENCE_MISMATCH |
| D3 | human JWT 作为运行身份 | 必须 401 LEGACY_JWT_FORBIDDEN（除非显式 `allow`，且不属于 C1 窗口） |
| D4 | 跨租户 token 访问他租户节点/会话 | 必须 403 TENANT_MISMATCH / 409 |
| D5 | 审计失败仍放行（受众拒绝） | 必须 503（RI-12） |
| D6 | enforce 下无 RIT 的 mTLS 流量被当作已认证 | **不得发生**；必须 401 |

### 组 E：审计与可观测

| ID | 检查 | 期望 |
|---|---|---|
| E1 | `runtime_audit_event` DENY 行 | `reason_code` 与 HTTP 错误码一致；`requestIdTag` 可关联；无 token 明文 |
| E2 | 受众拒绝 | `details.audienceGate`、`tokenAudience`、`tokenAudienceRegistered`、`shadowFolded=false` |
| E3 | 会话关联 | 已验签 + Manifest 复核通过时补 `sessionId/taskId/grantId/delegatedBy`；未验证声明不落库 |
| E4 | 行数边界 | 未路由拒绝按窗口限速；已路由拒绝仍逐请求写（已知残余） |
| E5 | 审计可用性 | 审计存储故障 → 503；不得静默放行 |

---

## 6. 回滚

### 6.1 回滚开关（按优先级）

| 级别 | 操作 | 效果 | 代价/约束 |
|---|---|---|---|
| R1（首选） | 恢复 `.env.prod` 到变更前备份（删除 `RUNTIME_IDENTITY_MODE` 行）→ 重建 governance | 回到代码默认 `shadow`；行为与变更前逐字一致 | 需重启（数十秒）；无 DB 变更 |
| R2 | 将 `RUNTIME_IDENTITY_MODE` 改为 `shadow` → 重建 | 同 R1，但 `.env.prod` 多一行；sha 与基线不同 | 更易操作，但破坏「逐字节恢复」证据 |
| R3 | 将 `RUNTIME_IDENTITY_MODE` 改为 `off` → 重建 | **在本 PEP 中与 shadow 放行/折叠行为相同**，不是「关闭检查」；仅审计 mode 值不同 | 不推荐作为回滚；不要宣称「off 完全关闭」 |
| R4 | 代码/镜像回滚到变更前 digest | 回到旧代码（无 G1-B）；受众注册表消失 | 需重建镜像；无迁移；可能丢失 G1-OL/G-F1 修复 |
| R5（最后手段） | `RUNTIME_IDENTITY_LEGACY_JWT=allow` 临时放行 human JWT | 让旧客户端可用 | **降低安全性**，需 SEC/Human 明确批准，窗口结束立即恢复 `deny`；不得作为常规回滚 |
| R6（禁止） | 删除 `runtime_audit_event`/审批/业务数据来「消除证据」 | — | **禁止**；审计与业务数据不得硬删 |

### 6.2 回滚步骤（R1，推荐）

```bash
# 0) 变更前已备份（本包要求）
#    /opt/eaagp/deploy/.env.prod.bak-c1-enforce-<UTC>
#    并记录 sha256 与行数

cd /opt/eaagp/deploy
sha256sum .env.prod
wc -l < .env.prod
grep -c '^RUNTIME_IDENTITY_MODE=' .env.prod || true

# 1) 逐字节恢复
cp -p .env.prod.bak-c1-enforce-<UTC> .env.prod
sha256sum .env.prod
cmp -s .env.prod .env.prod.bak-c1-enforce-<UTC> && echo BYTE_IDENTICAL=true

# 2) 重建 governance（不改 DB、不改 compose）
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance

# 3) 生效核对（只列关键变量，不导出全部 env）
docker inspect -f '{{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE || echo 'RUNTIME_IDENTITY_MODE=<unset>'
curl -s -o /dev/null -w '%{http_code}\n' --max-time 10 http://127.0.0.1:8080/healthz
```

### 6.3 回滚验证步骤

| # | 验证 | 期望 |
|---|---|---|
| 1 | `.env.prod` sha | 等于变更前基线；`cmp` 逐字节一致 |
| 2 | 容器 | `running`、`RestartCount=0`、镜像 digest 符合预期 |
| 3 | 容器 env | `RUNTIME_IDENTITY_MODE` 为空（shadow） |
| 4 | healthz | 200（连续 3 次） |
| 5 | mTLS 无 RIT 心跳 | 200（shadow 折叠恢复）；无凭据仍 401 `unauthorized` |
| 6 | 带 RIT 心跳/QMS | 200；审计 PERMIT |
| 7 | 错误受众 | 仍 401（全局门不受 mode 影响）；审计 `shadowFolded=true` |
| 8 | 四眼/控制台 | `/api/v1/approvals` 只读 200；无新拒绝 |
| 9 | 数据 | 无新增/删除审批、Grant、Session；`tenant_config` 行数不变 |
| 10 | 耗时 | 记录开始/结束与 healthz 恢复时间；目标 ≤15 分钟 |

### 6.4 代码/镜像回滚（R4）

```bash
# 记录当前镜像
docker inspect -f '{{.Image}}' deploy-governance-1

# 使用上一版本镜像/备份源码重建（按现有部署 runbook；不要手工改 schema_migrations）
# 回滚后复跑：g1b-endpoint-audience-registry / p1-runtime-resolve / p17-rit-pep
```

- C1 本身无迁移；镜像回滚不删 `tenant_config`（若同窗口应用 v64，表保留，旧代码忽略）。
- 不得用全库 dump 恢复来回滚 C1（会丢失变更后的其他写入）。

### 6.5 回滚触发条件（任一）

- 任一负向用例被放行（误放）；
- 生产节点/ resident 出现**非预期**的 401 增长，导致心跳/工具调用不可用；
- 四眼/控制台/审批出现 `RUNTIME_IDENTITY_REQUIRED` 或无法读取；
- healthz 不稳定、容器重启循环、启动断言失败；
- 审计行缺失/不一致，或审计存储 503 持续；
- `.env.prod` 出现本窗口之外的变更（并发变更）；
- Human/值班 Ops 判定业务不可接受。

**回滚不是失败**：C1 是安全收紧，可用性优先；回滚后保留证据、恢复 shadow、按 §5 组 C 定位误拒原因。

---

## 7. C1 是否依赖 v64 / D3（代码判定）

### 7.1 功能层：不依赖

| 层 | 问题 | 代码事实 | 结论 |
|---|---|---|---|
| 模式解析 | enforce 的值从哪来？ | `runtimeIdentityMode(env)` 只读 `process.env.RUNTIME_IDENTITY_MODE`；缺省/非法 → `shadow`（`pep.ts:63-67`） | **env 唯一来源** |
| 判定入口 | 是否查租户配置？ | `authorizeRuntimeOperation` 只用 `options.env` 与 `options.db`；`db` 用于撤销/会话/审计，不读 `tenant_config`（`pep.ts:432-608`） | **不查 D3 表** |
| 配置键 | `RUNTIME_IDENTITY_MODE` 是否登记在 D3？ | `TenantConfigKey = 'market.subscription.required'`；`TENANT_CONFIG_SPECS` 仅一个键（`tenant-config.ts:37`、`:87-95`） | **未登记** |
| 解析器使用方 | D3 解析器是否接入 PEP？ | 全仓库仅 `market/subscription.ts:139` 调用 `resolveTenantConfig`；PEP 无引用 | **未接线** |
| 迁移 | v64 是否改 PEP 表/行为？ | v64 只 `CREATE TABLE tenant_config` + `CREATE INDEX`；无 ALTER 现有表；无数据写入（`migration-v64-p1-tenant-config.sql`） | **无功能依赖** |
| 回滚 | C1 回滚是否要动 DB？ | 只是 env/镜像；无 C1 迁移 | **无 DB 回滚** |

### 7.2 部署层：有耦合（重要）

当前 HEAD 的容器入口是：

```js
// governance/scripts/migrate-and-start.mjs
await runMigrations();
await import('../dist/index.js');
```

`runMigrations()` 按 `db/migrations.mjs` 顺序应用所有未记录文件；当前 v63 之后**只有 v64 一个待应用文件**（`migrations.mjs:168-173`）。因此：

| 部署方式 | 是否应用 v64 | 说明 |
|---|---|---|
| 从当前 HEAD（`c46e174` 或含 `54fb132` 之后的提交）构建镜像 | **是**（自动） | v64 是部署副产物；`schema_migrations` 69 → 70 |
| 从 `b9eb468`（G1-B 代码 + C5 测试，**早于 v64**）构建 | **否** | 但缺少 G1-OL/G-F1/D3 等后续修复；不推荐 |
| 只改 env、不换镜像（假设镜像已含 G1-B） | **否** | 仅当现有镜像确实含 G1-B；文档当前称「未部署」，需 preflight 核实 |
| 只回滚 env（不换镜像） | 否 | C1 回滚不动 v64 表 |

**结论**：
1. **C1 的安全语义不依赖 v64/D3**：即使 v64 未应用、`tenant_config` 不存在，`RUNTIME_IDENTITY_MODE=enforce` 仍按代码生效；D3 表缺失只会影响订阅门（D3 的键），与 PEP 无关。
2. **但 C1 的推荐部署路径（当前 HEAD 镜像）会顺带应用 v64**。这使 C1 窗口与 D3 的 **AP-1** 成为同一动作的两个授权维度（见 [`d3-change-package.md`](d3-change-package.md) §6）；D3 的 **AP-2**（写 `tenant-a` 覆盖行）仍必须单独授权，C1 不触发它。
3. 如果 Human 要求「C1 窗口绝不应用 v64」，唯一干净做法是用 `< 54fb132` 的提交构建镜像；代价是放弃 G1-OL/G-F1 等修复，安全与可维护性更差，**不建议**。若采用，必须在变更单中记录源提交与已知缺口。
4. **反向不成立**：D3 AP-1（部署含 v64 的镜像）不要求 enforce；可以在 shadow 下单独完成 D3 迁移与覆盖行验证。

### 7.3 分阶段层：S1 局部 enforce 才依赖 D3

D2 草案的 S1 是「tenant-a 或单一 Tool 局部 enforce」。当前代码**没有**该能力：

- `runtimeIdentityMode()` 只接受全局 env 的 `off|shadow|enforce`；
- 路由级 PEP 没有 per-tenant/per-tool 参数；
- `tenant_config` 未登记 `runtime.identity.mode` 键，PEP 也不读它。

若 Human 要求 S1（而非全局），需要新增：

1. `tenant_config` 键（如 `runtime.identity.mode`）与 spec（枚举 `off|shadow|enforce`）；
2. `authorizeRuntimeOperation` 的租户/工具范围解析（在何处取 tenantId、Tool 维度键、优先级与全局冲突规则）；
3. 契约/ADR/迁移/测试（含 fail-safe 与回滚）；
4. 审计字段（`modeSource=tenant|global`）。

**因此：全局 C1 不依赖 v64/D3；S1 局部 enforce 依赖 D3 的配置基础设施（但属于新工作，不在本包范围）。**

---

## 8. SEC 允许进入 Enforce 的前置条件

> 结论现状：SEC 对 G1-B 的结论为 **CONDITIONAL / NOT ADMITTED**；G1-OL 复评为 **PASS（代码/测试）**，但生产准入不变。
> 以下为「允许进入 enforce 窗口」的最低条件，缺一不可。

### 8.1 代码/测试前置

| 项 | 现状 | 进入 enforce 的条件 |
|---|---|---|
| C2 威胁模型边界（受众 ≠ 权限边界；mTLS+shadow 不强制） | **完成**（契约 §11.6、ADR-0021） | 文档随窗口归档 |
| C3 受众拒绝审计输入边界 | **完成**（`audit-input.ts`；8/8） | 复跑通过 |
| C5 启动断言 fail-closed | **完成**（4/4，含 `hasRoute` 抛异常） | 复跑通过 |
| G1-OL L3/O-1/O-5/O-6/O-7 | **FIXED / SEC PASS** | 接受残余 R-1…R-10（或先做 R-1/R-2） |
| G1-B/G1-OL 回归 | 本包复跑：11/11、8/8、10/10、2/2、4/4、15/15、17/17、19/19、35/35；tsc 0 | 窗口前再跑一次 |
| C1（目标环境 enforce） | **NOT RUN** | 本窗口执行 |
| C4（AC7/AC8 + 四眼部署授权） | **NOT RUN** | 与本窗口同一授权/证据包；AC7/AC8 通过 |

### 8.2 运行前置

| # | 条件 | 验证方式 | 阻断后果 |
|---|---|---|---|
| S1 | 所有生产 runtime 客户端（节点、resident、DSH 子进程）RIT ready；无旧包/未启用 RIT 的客户端 | 节点报告 `ritReady=true`；`node-agent` 日志无 RIT error；`RUNTIME_IDENTITY_ENABLED=true` | 旧客户端 401 → 业务中断 |
| S2 | 生产 RIT 密钥/验签链正常 | `GET /api/v1/runtime/identity/keys` 返回公钥；`runtime.identity.issue` 近期 PERMIT | 无法签发/验签 → 全量 401/503 |
| S3 | 节点 scope 覆盖实际工具调用 | `qms.tool.invoke`（当前已具备）；ERP disabled；gateway 任一工具 scope | scope 不足 → 403 |
| S4 | 无 break-glass 常开 | `AUTH_DISABLED` ≠ `true`；`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未设置；`RUNTIME_IDENTITY_LEGACY_JWT` 未设置/`deny` | 误放 |
| S5 | shadow 观测期无未解释 mismatch | 建议 ≥24h（D2 S0 出口）；统计 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`/`scope` 拒绝；误拒清单清零 | 带病切换 |
| S6 | 审计存储健康、容量足够 | 最近写入正常；磁盘余量；DENY 行可查 | 503/证据缺失 |
| S7 | 回滚包与责任人就绪 | `.env.prod` 备份 + 镜像 digest + 回滚命令演练 | 无法回滚 → 不得开窗 |
| S8 | 四眼窗口隔离 | 不与 Listing/Grant 真实投票窗口重叠；无待处理审批 | 归因混乱 |
| S9 | Human 授权 + SEC 签核 + QA 证据复核 | 变更单/签署 | 无授权不得执行 |

### 8.3 SEC 残余（不阻塞，但必须书面接受）

- **I5** `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未纳入生产配置断言（`production-config.ts` 不检查）→ preflight 人工核对；
- **I2** 声明与路由绑定强度、**I3** 公开前缀精确匹配、**I4** shadow 审计 best-effort 可观测性；
- **R-3…R-10**（G1-OL 复评残余）：字段覆盖、query 解码失败脱敏、多副本限速口径等；
  **R-1**（限速键含 METHOD）与 **R-2**（限速未抑制 L3 DB 读）已于 2026-12-02 修复；
- **O-2** `requestUrlOriginalLength` 已补（2026-12-02，仅长度事实）；**O-7** 414 应用层审计 NOT POSSIBLE；
- 生产配置断言不校验 `RUNTIME_IDENTITY_MODE` 本身（拼写错误回退 shadow）→ 依赖 §9 preflight。

---

## 9. 窗口前只读 preflight（不改变任何状态）

> 在治理主机 `10.0.6.185` 执行（`cocomao` + sudo；口令只经 `EAAGP_SUDO_PW`）。不要在命令行/日志写 secret。

```bash
# 1) env 指纹与关键行数（不打印内容）
cd /opt/eaagp/deploy
sha256sum .env.prod
wc -l < .env.prod
grep -c '^RUNTIME_IDENTITY_MODE=' .env.prod || true
grep -c '^RUNTIME_IDENTITY_LEGACY_JWT=' .env.prod || true
grep -c '^RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=' .env.prod || true
grep -c '^AUTH_DISABLED=' .env.prod || true
grep -c '^MARKET_' .env.prod || true
grep -c '^KNOWLEDGE_RELEVANCE_' .env.prod || true

# 2) 容器/镜像（不导出全部 env）
docker inspect -f '{{.State.Status}} restart={{.RestartCount}} image={{.Image}} created={{.Created}}' deploy-governance-1
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE || echo '<unset>'
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_LEGACY_JWT || echo '<unset>'
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE || echo '<unset>'
docker exec deploy-governance-1 printenv AUTH_DISABLED || echo '<unset>'

# 3) 代码/启动断言
docker exec deploy-governance-1 test -s /app/dist/runtime-identity/audience-registry.js && echo G1B_CODE=yes
docker logs --since 10m deploy-governance-1 2>&1 | grep -E 'endpoint audience registry|migrate' | tail -20

# 4) 健康
curl -s -o /dev/null -w '%{http_code}\n' --max-time 10 http://127.0.0.1:8080/healthz

# 5) 迁移（只读）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*), max(filename) FROM schema_migrations;"
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A \
  -c "SELECT count(*) FROM schema_migrations WHERE filename='migration-v64-p1-tenant-config.sql';"

# 6) RIT/审计近期证据（只读）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT reason_code, outcome, count(*)
  FROM runtime_audit_event
 WHERE occurred_at > now() - interval '24 hours'
 GROUP BY reason_code, outcome ORDER BY 3 DESC;"
```

**preflight 停止点**：

- `.env.prod` sha/行数与基线不符，或存在本窗口之外的 `RUNTIME_IDENTITY_MODE` 行 → 停止；
- `RUNTIME_IDENTITY_LEGACY_JWT=allow`、`ALLOW_ADMIN_ISSUE=true`、`AUTH_DISABLED=true` → 停止；
- 镜像不含 G1-B 代码，或启动日志有注册表断言错误 → 先部署镜像（另行授权），不得只改 env；
- v64 行数/迁移总数与预期不符，或有其他待执行迁移 → 先与 D3/部署窗口对齐；
- RIT 签发/心跳 24h 内异常或误拒清单未清零 → 停止；
- 备份不可读/未验证 → 停止。

---

## 10. NOT RUN 声明

- 部署含 G1-B/G1-OL 的 governance 镜像：**NOT RUN**；
- 修改 `.env.prod` / 容器 env / 切 `enforce`：**NOT RUN**；
- AC7 生产边界（sha、healthz、容器 env、mTLS-only、审计抽查）：**NOT RUN**；
- AC8 生产回滚演练：**NOT RUN**（仅完成设计）；
- 真机 mTLS-only、长任务跨 TTL、runtime.resolve 端到端：**NOT RUN**；
- D3 的 v64/覆盖行：**NOT RUN**（见 [`d3-change-package.md`](d3-change-package.md)）；
- 四眼真实双人投票：**NOT RUN**（独立事项）。

---

## 11. 复跑证据（2026-12-02，HEAD `c46e174`，工作目录 `governance/`）

| 套件 | 结果 |
|---|---|
| `g1b-endpoint-audience-registry.test.mjs` | **11/11 pass** |
| `g1b-audit-input-bounds.test.mjs` | **8/8 pass** |
| `g1b-audit-denial-correlation.test.mjs` | **10/10 pass** |
| `g1b-o7-max-param-length.test.mjs` | **2/2 pass** |
| `g1b-hasroute-failclosed.test.mjs` | **4/4 pass** |
| `p17-rit-pep.test.mjs` | **15/15 pass** |
| `p1-7b-bearer-rit.test.mjs` | **17/17 pass** |
| `p1-16-qms-mcp-http.test.mjs` | **19/19 pass** |
| `p1-runtime-resolve.test.mjs` | **35/35 pass** |
| `tsc -p tsconfig.json --noEmit` | **exit 0** |

真实性边界：测试使用进程内 Ed25519 测试密钥 + 测试 PostgreSQL/桩；未连接生产、未部署、未切 enforce。

---

## 12. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-02 | 首版：路由/受众/scope 范围、mTLS 分支、shadow 证据、AC7/AC8、正/负/误拒矩阵、回滚、v64/D3 依赖判定、SEC 前置、preflight；全部 NOT RUN |
