# SEC 独立安全评审：G1-B 端点受众注册表（Endpoint Audience Registry）

- 评审类型：Security Engineering Review（独立、只读）
- 评审对象：ADR-0021、契约 §11/§12、设计说明 `docs/ops/g1-b-endpoint-audience-registry.md`
- 代码基线：`b3a3b5d`（`feat(sec): G1-B endpoint audience registry for pure-bearer runtime resolve`），其父基线 `992e64d`
- 评审日期：2026-12-01（Asia/Shanghai）
- 评审授权：Human 明确授权「独立安全评审 G1-B Endpoint Audience Registry；只读，不改代码/配置，不部署」
- 评审方法：文档比对 → 独立读码 → 独立攻击面探针（自建 Fastify 5.12.7 复现，未改仓库代码）→ 运行既有测试与 `tsc`
- 评审人：SEC Agent

## 1. 结论

| 层面 | 结论 |
|---|---|
| **代码与测试安全性** | **SIGNED**：未发现 Critical / High 缺陷；受众选择为单值、默认策略为既有 gateway、路径以路由模板为权威、启动断言不可通过配置跳过、未引入绕过开关 |
| **生产部署准入** | **CONDITIONAL（不满足）**：AC7/AC8 NOT RUN；且受众隔离在**携带节点证书的流量 + `RUNTIME_IDENTITY_MODE` 默认 shadow** 下并非强制，仅是审计可观测 |
| **总体结论** | **CONDITIONAL**（见 §7 条件 C1–C5） |

> 一句话：**这段代码可以签，但这个变更现在还不能上生产。** 代码层面的受众门做对了（纯 Bearer 路径严格 fail-closed）；受影响的不是代码正确性，而是「受众隔离 = 权限隔离」的口径、以及 mTLS + shadow 下隔离不生效这一部署前提。

## 2. 评审范围与真实性边界

**在范围内**：`governance/src/runtime-identity/audience-registry.ts`、`global-runtime-auth.ts`、`index.ts`、`delivery/runtime-resolve.ts`、`runtime-identity/pep.ts`、`claims.ts`、`authority.ts`、`routes.ts`、`fleet-v1.ts`、`gateway.ts`、`integrations/erp-mcp-http.ts`、`integrations/qms-mcp-http.ts`，以及相关测试断言与文档口径。

**明确不在范围内**：`.env.prod`、compose、容器 env、生产 gate、部署与回滚演练（AC7/AC8）、镜像构建。

**真实性边界**：

- 所有 RIT 均为进程内 **Ed25519 测试密钥**签发；ERP/QMS 为 mock 适配器/桩 DB。
- 未连接生产、未部署、未切换 `RUNTIME_IDENTITY_MODE`。
- 本次评审**未修改任何代码、配置或文档**（除本报告），**未 push**。
- 独立探针在仓库外临时文件运行（`%TEMP%\sec-g1b-probe*.mjs`），仅引用仓库 `node_modules/fastify`，不写入仓库。

**与平行 QA 报告的关系**：同一基线上另有 QA 独立验收报告
[`qa-g1-b-endpoint-audience-registry.md`](./qa-g1-b-endpoint-audience-registry.md)（结论 **PASS WITH GAPS**，QA-G1B-01…08）。两者互不冲突：QA 覆盖测试复跑与 AC1–AC8 证据、声明漂移与 `routerPath` 死代码等；**本 SEC 报告额外覆盖 QA 未列入的 M1（mTLS 路径绕过全局受众门）、L1（签发端自选受众）、L2（gateway 端点间无受众隔离）、L4（404 审计膨胀）与 I3/I5（公开前缀、break-glass 配置断言）**。两报告均判定生产准入 **NOT ADMITTED**。

## 3. 核查结论（按评审任务点）

### 3.1 受众隔离：resolve ↔ gateway / ERP / QMS / RI-03 / RI-03b — **成立（有边界）**

| 方向 | 结论 | 独立证据 |
|---|---|---|
| resolve token → gateway | **401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`** | `p1-7b` 生产装配用例；`p17-rit-pep` RI-03（route-PEP enforce）均实测通过 |
| resolve token → ERP | **401 + DENY 审计** | RI-03b（`p17-rit-pep`）实测通过 |
| resolve token → QMS | **401 + DENY 审计** | `p1-16` 新增用例实测通过 |
| gateway token → resolve | **401** | `p1-7b` AC2（生产全局门）实测通过 |
| resolve token → 未登记端点 | **401（默认 gateway）** | `p1-7b` 默认策略用例（`resolutionReason=ROUTE_NOT_REGISTERED`）实测通过 |

**机制核对**：`RUNTIME_IDENTITY_AUDIENCES` 只作 claims 允许集（`claims.ts:33-36`），端点选择由 `resolveEndpointAudience()` 返回**单值**（`audience-registry.ts:204-243`），全局门把该单值逐字传给 `authenticateRuntimeIdentity({audience})`（`global-runtime-auth.ts:85-88`）；`authorizeRuntimeOperation` 同样只传单值（`pep.ts:299-316`）。全仓库不存在把允许集交给校验器的路径（`authenticateRuntimeIdentity` 内部只透传 `audience`，`authority.ts:467-472`）。**这是本卡最关键的安全不变量，做对了。**

**但有两处边界必须写入结论口径（见 M1/L1/L2）**：

1. **mTLS 路径不经过全局受众门**：mTLS 分支在 RIT 分支之前 `return`（`global-runtime-auth.ts:52-68` vs `:75`），因此「带已登记节点指纹 + 任意受众 RIT」的请求，其受众只由**路由级** `authorizeRuntimeOperation` 检查；而路由级在 `shadow`（生产默认）下**折叠为放行**（`pep.ts:333-355`）。生产配置要求 `MTLS_REQUIRE_CLIENT_CERT=true`（`production-config.ts:10`），但 `tlsServerOptions` 实际只设 `requestCert:true, rejectUnauthorized:false`（`tls.ts:13`），即 TLS 层**请求但不强制**客户端证书（注释明确「浏览器 SSO 不持客户端证书」）。因此生产同时存在两条路径：携带已登记节点证书 → 走 mTLS 分支、受众仅路由级；无证书纯 Bearer → 走受众门。前者的隔离强度取决于 `RUNTIME_IDENTITY_MODE`。
2. **5 个 gateway 受众端点之间没有受众隔离**：gateway / ERP / QMS / 两个心跳共用 `eaagp-gateway`（`audience-registry.ts:77-116`）。ERP↔QMS 的隔离来自 `erp.tool.invoke` / `qms.tool.invoke` scope 预检 + PDP（`qms-mcp-http.ts:508-519`、`gateway.ts:686-697`），不是受众；且 shadow 下 scope 拒绝同样折叠。

### 3.2 默认策略 fail-closed — **成立**

- 未登记/未路由/方法不匹配/非规范路径 → `ENDPOINT_AUDIENCE_DEFAULT = eaagp-gateway`（`audience-registry.ts:52`、`:204-243`）。
- 该默认值等于修复前全局门对所有端点的行为，因此「新增端点不会自动获得更宽受众」成立；需要非默认受众必须显式登记且过启动断言。
- 方向验证：resolve 受众 token 打未登记端点 → **401**（不是 404、不是放行）。实测通过。
- 启动断言额外要求注册表至少有一个非默认受众端点（`:384-386`），防止 resolve 条目被删后静默退回 gateway；实测通过（`G1-B drift：注册表只有默认受众`）。

### 3.3 路径规范化 / 编码 / 尾斜杠 / 方法不匹配是否可绕过 — **不可绕过**

我在仓库外用独立 Fastify 5.12.7 探针复现（不依赖被测代码），结论与文档 §3.3 一致，并补充两个文档未列的实测项：

| 请求 | Fastify 结果 | `req.routeOptions.url` | 受众判定 |
|---|---|---|---|
| `POST /api/v1/runtime/resolve` | 200 | `/api/v1/runtime/resolve` | resolve |
| `POST /api/v1/runtime/%72esolve` | **200** | `/api/v1/runtime/resolve`（静态段已解码） | resolve |
| `POST /api/v1/runtime/./resolve`、`/x/../resolve` | **200** | `/api/v1/runtime/resolve`（点段路由前已归一） | resolve |
| `POST /api/v1/runtime%2Fresolve`、`/runtime/%2Fresolve` | 404 | `null` | 默认 gateway → resolve token 401 |
| `POST /api/v1/runtime/resolve/` | 404 | `null` | 默认 gateway → 401 |
| `POST /api/v1/runtime/resolve/extra` | 404 | `null` | 默认 gateway → 401 |
| `GET` / `HEAD /api/v1/runtime/resolve` | 404 | `null` | 默认 gateway → 401 |
| `POST //api/v1/runtime/resolve`、`/API/v1/...` | 404 | `null` | 默认 gateway → 401 |
| `POST /api/v1/nodes/node-001/heartbeat` | 200 | `/api/v1/nodes/:id/heartbeat` | gateway |
| `POST /api/v1/nodes/node%2F001/heartbeat` | 200 | 同上 | gateway |

**关键独立发现**：`onRequest` 对 404 请求**照常执行**（探针记录 `is404=true`、`routeUrl=null`）。这证实文档 §3.3 的表格机制描述正确（404 → routeOptions.url 为 null → 默认 gateway），也意味着 3.3 的 fail-closed 是「门在 404 之前拒绝」，而非「404 顺带挡住」。**没有发现任何把 404/变体路径错误映射到 resolve 受众的路径。**

`normalizeEndpointPath`（`audience-registry.ts:167-181`）确认为**纯诊断**用途：`resolveEndpointAudience` 只在 `routeTemplate` 为空时把它写进 `path`/诊断字段（`:206`、`:238`），从不据此匹配注册表；方向确为 fail-closed。

### 3.4 启动断言是否可被跳过 — **生产路径不可跳过；有两处可加固**

- `assertEndpointAudienceRegistry(app)` 在 `buildGovernanceApp` **末尾无条件调用**（`index.ts:200`），无环境变量/参数开关；`buildGovernanceApp` 是唯一应用装配入口（`index.ts:100`，生产 `isEntryPoint()` 分支 `:233-235`），唯一注入点 `options.registry` 仅出现在测试/私域调用（`audience-registry.ts:316-319`），生产不可达。
- 六类条件中五类无条件检查；第 5 类「app 上不存在对应 Fastify 路由」被 `if (typeof hasRoute === 'function')` 包裹（`:354-357`）——采用 Fastify 5.12.7 时该检查**确实生效**（探针：`hasRoute({POST,模板})=true`、尾斜杠/GET/具体参数路径=`false`，模板参数路由正确返回 true）。但若未来 Fastify 主版本移除或测试替身缺少 `hasRoute`，该条件会**静默降级**（见 I1）。
- 单元测试覆盖条件 1–6 + 声明冲突（`g1b-endpoint-audience-registry.test.mjs`，11/11 实测通过）。

### 3.5 DENY 审计 actor 六字段与 shadow 折叠 — **达标，有一处关联性缺口**

- 受众拒绝写 `runtime_audit_event`：`outcome=DENY`、`reason_code=RUNTIME_IDENTITY_AUDIENCE_MISMATCH`、`details.audienceGate=endpoint-registry|route-pep`、`details.shadowFolded=true`（全局门 `global-runtime-auth.ts:115-133`；路由 PEP `pep.ts:336-353`）。
- actor 采信规则正确：**只有验签通过**才取 `sub`/`tenantId`（`pep.ts:152-166`），未验签回退 `runtime-audience-denied:*` 占位，绝不使用 `legacy-human-jwt`（`pep.ts:222`、`audit.ts:208-233`）。这一点是防「伪造 token 污染审计 actor」的关键，实现正确。
- 实测：`p1-7b` 断言 `runtime_identity=runtime:node:node-001`、`tenant_id=tenant-a`、`endpointId/routeTemplate/tokenAudience/resolvedAudience`；`p1-runtime-resolve` 的 G2 用例断言 shadow 下仍落可辨 DENY（`shadowFolded=true`、`audienceGate=route-pep`、`tokenAudience=eaagp-gateway`）；`p1-16`/RI-03b 断言 ERP/QMS 拒绝审计。
- 缺口：`sessionId`/`taskId`/`grantId`/`delegatedBy` 始终为 `null`，且 resolve 请求体声明的 `sessionId`/`taskId` 未写入 `details`（见 L3）。

### 3.6 是否引入绕过开关 / 降级 — **未引入**

`git show b3a3b5d` 新增代码中**没有任何新增环境变量开关**；命中的 `AUTH_DISABLED`/`SERVICE_PRINCIPALS`/`SERVICE_TENANT_ID` 全是**从 `index.ts` 原样搬移**的既有分支（diff 逐行核对，见 §4.1）。`RUNTIME_IDENTITY_MODE` 是既有 P1 开关，本卡未改其默认值。RIT 失败路径不降级到 human token（`global-runtime-auth.ts:75-136`：RIT 形状命中后 catch 直接 401，不落入 human 分支）。

## 4. 独立代码证据

### 4.1 抽取是否改变了既有语义 — **未改变**

`index.ts → global-runtime-auth.ts` 的 diff 逐行核对：公开路径、`AUTH_DISABLED`、mTLS/服务主体/节点登记、human token 分支**逐字保留**；唯一行为变化是 RIT 分支的 `audience` 由固定常量改为 `resolution.audience`，并新增受众拒绝审计。`PUBLIC_PREFIXES` 由可变数组改为 `Object.freeze` 只读数组（`global-runtime-auth.ts:40-42`），语义不变。

### 4.2 注册表覆盖完整性 — **完整**

全仓库 `authorizeRuntimeOperation(` 调用点恰为 6 处（`fleet-v1.ts:593`、`:684`；`runtime-resolve.ts:676`；`gateway.ts:686`；`erp-mcp-http.ts:318`；`qms-mcp-http.ts:508`），与注册表 6 条一一对应（`audience-registry.ts:68-117`）。不存在「消费 RIT 但未登记」的端点；未登记端点全部落默认 gateway。

### 4.3 断言与声明的绑定强度 — **有限（I2）**

断言比较「注册表 ↔ 声明 ↔ `hasRoute`」，但 `declareEndpointAudience(app, {...})` 是任意模块可调的普通函数，`module`/`registrar` 字段明确「不参与判定」（`audience-registry.ts:61-64`）。即：若代码把「为路径 Q 的声明」写在「路径 P 的路由」里，而 Q 另有路由，断言仍会通过。需改代码才能触发 → 属源审控制范围，非运行期攻击面。

## 5. 运行证据（本次评审实际执行）

工作目录 `governance/`，Node `C:\Program Files\nodejs\node.exe`（v24.19.0），Fastify 5.12.7。

| 命令 | 结果 |
|---|---|
| `node --import tsx --test test/g1b-endpoint-audience-registry.test.mjs` | **11/11 pass**，0 fail，进程正常退出 |
| `node --import tsx --test test/p1-7b-bearer-rit.test.mjs` | **16/16 pass**，0 fail，正常退出 |
| `node --import tsx --test test/p17-rit-pep.test.mjs` | **15/15 pass**（含 RI-03、RI-03b），0 fail，正常退出 |
| `node --import tsx --test test/p1-16-qms-mcp-http.test.mjs` | **19/19 pass**，0 fail，正常退出 |
| `node --import tsx --test test/p1-runtime-resolve.test.mjs` | **35/35 断言 pass**，0 fail；见 I6（runner 未自行退出） |
| `node --import tsx --test test/p17-rit-authority.test.mjs test/p17-rit-token.test.mjs` | **28/28 pass**，0 fail，正常退出 |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0**（0 error） |
| 独立 Fastify 路由/`hasRoute` 探针（仓库外） | 见 §3.3；`routeOptions.url` 与 `hasRoute` 语义全部符合设计假设 |

**NOT RUN（本卡未授权）**：AC7 生产边界（部署、`.env.prod` sha、`healthz`、容器 env 对比）、AC8 回滚演练、真机 mTLS/真机纯 Bearer、`RUNTIME_IDENTITY_MODE=enforce` 生产切换。
**SEC 未重跑（沿用开发证据；这些文件未被本卡 diff 触及）**：`p07-erp-*`、`p1-12`、`p1-10`、`gw03`。`pep.ts` 虽被修改，但其拒绝/审计路径已由 `p17-rit-pep`（15）与 `p1-16`（19）覆盖。

## 6. 发现清单

严重度定义：**高** = 可绕过隔离/提权；**中** = 隔离在特定部署形态下不生效或口径失真；**低** = 局部硬化/可观测性缺口；**提示** = 记录即可。

### M1（中）mTLS 路径绕过全局受众门：携带已登记节点证书时受众仅由路由级检查，shadow 下折叠为放行

- **证据**：`global-runtime-auth.ts:52-68`（指纹命中 mTLS 分支先 `return`）vs `:75`（RIT 分支）；`pep.ts:333-355`（shadow 折叠为 `allowed=true`）；`tls.ts:13`（`requestCert:true, rejectUnauthorized:false`——TLS 层请求但不强制客户端证书）；`production-config.ts:10`（生产要求 `MTLS_REQUIRE_CLIENT_CERT=true`，仅用于要求 `MTLS_CA_FILE`）；契约 §11.4 第 362-363 行已自述该路径。
- **影响**：凡携带已登记节点证书（真实 socket 证书或受信代理 `X-Client-Cert-Fingerprint`）的请求，不经过全局受众门；若 `RUNTIME_IDENTITY_MODE=shadow`（默认），resolve 受众 token 打 gateway/ERP/QMS 在路由级只写审计、不阻断，且请求以 mTLS 节点身份继续。AC2「隔离 PASS」只在纯 Bearer（无证书）或 enforce 下成立。按 mTLS 接入的节点 agent 即属前者，因此这是生产的两条流量形态之一，不能按「仅纯 Bearer」理解本卡的隔离覆盖。
- **附注（超出本卡 diff，属既有配置语义）**：`MTLS_REQUIRE_CLIENT_CERT` 的名称暗示传输层强制，但 `tlsServerOptions` 从未设 `rejectUnauthorized:true`，实际是「请求 + 路由层鉴权」。这与本卡受众门叠加后，使「哪些请求受全局受众门保护」取决于是否带证书，建议在运行手册中写明。
- **定性**：非本卡引入（mTLS 优先级与 shadow 语义均为 P1 既有），但**直接改变本卡安全结论的适用条件**。
- **修复/处置**：部署前置强制 `RUNTIME_IDENTITY_MODE=enforce`（C1）；契约 §11 明确「受众隔离 = 纯 Bearer 全局门 + enforce 路由级」两段式口径（C2）。

### L1（低）签发端允许调用方自选受众 ⇒ 受众是 token 绑定，不是权限边界

- **证据**：`routes.ts:193`（`body.audience` → `audience`，缺省 gateway）；`authority.ts:226`（`aud: input.audience ?? 'eaagp-gateway'`），仅由 `:240` 的自检把 `aud` 限制在两条允许集内。
- **影响**：任何已登记节点/服务（mTLS）都可为自己签发 `eaagp-runtime-resolve` 或 `eaagp-gateway`。RI-03 能阻止「一个受众的令牌被重放到另一端点」，但不能阻止「可签发方获取另一受众」。真正的权限边界是 scope + session binding + PDP。
- **修复/处置**：不改代码；在契约 §11/ADR-0021 写明该边界（C2）。若期望受众成为权限层，需按端点白名单约束签发（后续卡）。

### L2（低）gateway 受众端点之间无受众隔离，ERP/QMS 依靠 scope + PDP

- **证据**：注册表 `gateway.mcp.check`/`erp.mcp`/`qms.mcp`/两个心跳全部 `eaagp-gateway`（`audience-registry.ts:77-116`）；ERP/QMS 分别要求 `erp.tool.invoke`/`qms.tool.invoke`（`qms-mcp-http.ts:513`；`erp-mcp-http.ts:323`），网关为 `requiredAnyScope`（`gateway.ts:691`）。
- **影响**：`aud=eaagp-gateway` 的令牌可在这些端点间重放，受众门不拦；ERP→QMS 的跨域调用在 enforce 下被 scope 预检拒（403），在 shadow 下折叠放行。文档表述「受众隔离（ERP/QMS）」易被误读。
- **处置**：口径修正（C2）；不新增受众条目（当前设计正确，新增受众会扩大签发面）。

### L3（低）受众拒绝的审计 actor 缺少会话关联；越界 `aud` 时 `tokenAudience` 为空

- **证据**：`pep.ts:152-166` 固定返回 `sessionId/taskId/grantId/delegatedBy: null`；全局门 `details` 只从 `failure.details.tokenAudience` 取值（`global-runtime-auth.ts:129`），而 `claims.ts:280-284` 的「aud 不在允许集」分支只给 `details.aud`/`allowed`，无 `tokenAudience`。
- **影响**：resolve 端点被拒的请求无法关联到它想访问的 session；`aud` 越界（仅能用部署密钥伪造）的审计缺 token 受众字段。契约 §5 允许非会话操作 `sessionId=null`，故不构成违约，但降低 RI-04/AC4 排障价值。
- **修复建议**：在 resolve 场景把请求体声明的 `sessionId`/`taskId` 写入 `details`（显式标注 `claimed`/未校验），并统一 `tokenAudience` 取值（`details.tokenAudience ?? details.aud ?? null`）。

### L4（低）404/非规范路径上的 `resource`/`requestUrl` 攻击者可控且无长度上限

- **证据**：404 时 `routeTemplate=null` → `resolution.path = normalizedUrlPath`（或为 `null` 时回落 `req.url`）；`global-runtime-auth.ts:120` 的 `resource = \`${req.method} ${resolution.path ?? req.url}\``；`pep.ts:236` 的 `details.requestUrl = req.url`（含 query）。`normalizeEndpointPath` 只拒绝控制字符/空白/`%`/`//`/尾斜杠，不限制长度与内容。`runtime_audit_event.event_id` 由 `requestId+actor+action+resource+outcome` 内容寻址（`audit.ts:133-148`），生产 `requestId` 为 `randomUUID()`（`index.ts:104`），每次请求唯一。
- **影响**：持有任一**有效但受众不符** RIT 的主体可对任意 404 路径发请求，每条产生一行 `runtime_audit_event`（`resource` 最长可达 Node URL 上限），造成审计表/存储膨胀；`resource` 可含 Unicode/引号，影响下游导出可读性。
- **修复建议**：未路由/非规范时用常量 `resource`（如 `unrouted`）或截断至固定长度；`details.requestUrl` 同样截断；`resource` 保持只存路由模板。
- **定性**：不阻断本次签核（需有效 RIT，且仅为审计资源消耗），但**部署前应修复或由 Human 书面接受**（C3）。

### I1（提示）`hasRoute` 缺失时启动断言静默降级

`audience-registry.ts:354-357`：`if (typeof hasRoute === 'function' && !hasRoute(...))`。Fastify 5.12.7 下生效；但条件 5（路由未注册）会在缺少 `hasRoute` 的实现上**静默跳过**，属断言层的 fail-open。建议改为 `hasRoute` 非函数即抛错（C5）。

### I2（提示）声明与路由无强制绑定

见 §4.3。建议后续用「在 `app.route()` 同址登记」或调用点 token 绑定，使 `module`/`registrar` 参与判定。

### I3（提示）`PUBLIC_PREFIXES` 前缀匹配是全局门（含受众门）的旁路面

`global-runtime-auth.ts:50`：`PUBLIC_PREFIXES.some(p => req.url.startsWith(p))`。当前 `/admin` 无对应路由、其余前缀为公开端点（grep 确认仅 `/healthz` 路由存在），**当前无暴露**。但任何未来以这些字符串开头的受保护路由会整条绕过身份与受众门。建议改为精确匹配或段边界匹配，并加启动断言：「不存在以公开前缀开头的受保护路由」。

### I4（提示）shadow 下受众拒绝审计是 best-effort

`recordRuntimeAudienceDenialAudit` 吞掉写入异常并返回 `false`（`pep.ts:241-243`）。这是为避免 shadow 把审计故障放大成 503 的有意取舍，但意味着「G2 不可折叠审计」在审计存储不可用时**没有证据**。建议：写入失败时输出结构化日志/指标（不改变响应），使该缺口可观测。

### I5（提示）`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未被生产配置断言禁止

`production-config.ts:4-27` 禁止 `AUTH_DISABLED`，但未禁止 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`（`routes.ts:133`）。该 break-glass 允许人类 admin 为任意 `nodeId` 签发任意已登记 scope/受众的 RIT，会同时击穿身份与受众边界，而 AC7 明确要求「未开 ALLOW_ADMIN_ISSUE」。建议纳入 `assertProductionConfig` 的 fail-closed 列表，或要求显式二次确认。

### I6（提示）`p1-runtime-resolve` 测试 runner 未自行退出

35 条断言全部 `✔`、0 `✖`，但进程在最后一条断言后未在 ~12 分钟内退出，且日志中无 postgres 关闭记录（疑似 Windows 下 embedded-postgres teardown / 泄漏句柄）；因此**未观察到最终 `ℹ pass 35` 汇总行**。同为 DB 套件的 `p1-7b`(16)、`p17`(15)、`p1-16`(19) 均正常退出。不是产品缺陷，但影响 CI 证据可复现性，建议排查 `after` 钩子。

## 7. 生产部署前置判定

| 前置项 | 状态 |
|---|---|
| 代码/测试安全性（本报告） | **PASS**（无 High/Critical） |
| AC7 生产边界（部署、`.env.prod` sha、`healthz`、容器 env 对比） | **NOT RUN**（未授权部署） |
| AC8 回滚（revert + 重建镜像 + 回归） | **NOT RUN**（未部署） |
| `RUNTIME_IDENTITY_MODE=enforce` | **未设置/未验证**（代码默认 shadow） |
| `AUTH_DISABLED` / `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 生产未启用 | **未验证**（部署窗口核对项） |

**判定：HTTP 入口生产准入 NOT ADMITTED。** 本报告不构成生产准入，也不替代 D2/部署窗口的 Four-Eye 授权。

**部署前必须满足（C1–C5）**：

- **C1**：目标环境 `RUNTIME_IDENTITY_MODE=enforce`；否则受众隔离对携带节点证书的流量只是观测（M1）。
- **C2**：契约 §11 / ADR-0021 增补威胁模型边界：受众隔离是「端点—令牌绑定」，不是权限边界；ERP/QMS 之间靠 scope + PDP；mTLS + shadow 下不强制（M1/L1/L2）。
- **C3**：L4 的审计输入边界修复，或由 Human 书面接受为残余风险。
- **C4**：部署窗口执行 AC7（`.env.prod` sha、`healthz`、容器 env 对比、`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`/`AUTH_DISABLED` 未启用）与 AC8（revert + 重建 + `p17`/`p1-runtime-resolve`/`g1b` 回归），并取得独立部署授权。
- **C5**（建议，不阻塞）：I1 `hasRoute` fail-closed 化。

## 8. 残留风险

| ID | 风险 | 现状 / 控制 |
|---|---|---|
| R1 | 受众边界被误读为权限边界 | M1/L1/L2 已登记；C2 要求口径修正；实际边界 = scope + session binding + PDP |
| R2 | 路径匹配漂移 | 以路由模板为权威；独立探针复现编码/点段/尾斜杠/前缀/方法行为；启动断言 + 11 用例 |
| R3 | mTLS + shadow 下隔离不生效 | M1；C1 强制 enforce；shadow 仍写可辨 DENY 审计 |
| R4 | 审计资源膨胀（有效 RIT 打 404） | L4；C3 修复或书面接受 |
| R5 | 断言降级（`hasRoute` 缺失 / 声明与路由脱钩） | I1/I2；当前 Fastify 版本下生效，属源审控制 |
| R6 | 公开前缀旁路 | I3；当前无暴露路由，需防未来漂移 |
| R7 | break-glass 签发面 | I5；部署窗口核对 + 建议纳入生产配置断言 |
| R8 | 审计存储故障时 shadow 无证据 | I4；建议日志/指标兜底 |
| R9 | 生产验收未做 | AC7/AC8 NOT RUN；NOT ADMITTED |
| R10 | 测试 runner 未退出 | I6；不影响断言结果，影响 CI 时长 |
| R11 | 未来开启 `ignoreTrailingSlash:true` 时尾斜杠 `/resolve/` 会命中同一模板并获得 resolve 受众 | 仍是同一路由，语义可接受；但开启该选项时必须回归 `g1b` 与 `p1-runtime-resolve` 的尾斜杠用例（现用例假设 404） |

## 9. 参考

| 类别 | 位置 |
|---|---|
| 注册表 / 断言 / 规范化 | `governance/src/runtime-identity/audience-registry.ts`（`:52`、`:68`、`:167`、`:204`、`:279`、`:332`、`:354`） |
| 全局门 | `governance/src/global-runtime-auth.ts`（`:40`、`:50`、`:52`、`:75`、`:85`、`:115`、`:120`）；装配 `index.ts:111`、`:200` |
| 路由级受众 / shadow 审计 | `governance/src/runtime-identity/pep.ts`（`:152`、`:210`、`:222`、`:299`、`:336`）；`claims.ts:285-290`；`authority.ts:226`、`:240`、`:467`；`routes.ts:193` |
| Resolve 路由 | `governance/src/delivery/runtime-resolve.ts:676-690`、`:1039` |
| 心跳 / 网关 / ERP / QMS 声明 | `fleet-v1.ts:427-442`；`gateway.ts:401`、`:686-697`；`erp-mcp-http.ts:226`、`:318`；`qms-mcp-http.ts:457`、`:508-519` |
| 生产配置断言 | `governance/src/production-config.ts:4-27` |
| 契约 | `docs/contracts/phase2-p1-runtime-identity-audit.md` §5、§11、§12 |
| ADR | `docs/adr/0021-endpoint-audience-registry.md` |
| 设计说明 | `docs/ops/g1-b-endpoint-audience-registry.md` |
| 平行 QA 报告 | `docs/ops/qa-g1-b-endpoint-audience-registry.md`（PASS WITH GAPS；与本报告互补，均 NOT ADMITTED） |
| 评审卡 | `docs/ops/g1-runtime-resolve-bearer-gate-review.md` |

## 10. 签署

- 结论：**CONDITIONAL**（代码与测试层 SIGNED；生产部署准入 NOT ADMITTED）
- 阻塞项：无 High/Critical 代码缺陷；部署前置为 C1–C4（其中 C1/C4 属部署授权范畴，C2 属文档口径，C3 属低风险硬化）
- 本次评审未部署、未改生产、未改代码/配置、未 push；提交仅本报告路径
- 报告路径：`docs/ops/sec-g1-b-endpoint-audience-registry.md`
