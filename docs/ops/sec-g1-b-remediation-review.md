# SEC 复评报告：G1-B 整改（C2 / C3 / C5）

- 复评类型：Security Engineering Review（Human 授权的**整改复评**，只读）
- 复评对象：commit `443e6d3`（`fix(sec): G1-B SEC review C2/C3/C5 - audience threat-model, bounded audit input, fail-closed hasRoute`）；O-3/O-4 关闭提交见 §12（父提交 `2b5f190`）
- 上一轮评审：[`sec-g1-b-endpoint-audience-registry.md`](./sec-g1-b-endpoint-audience-registry.md)（结论 CONDITIONAL；前置条件 C1–C5）
- 交叉基线：[`qa-g1-b-endpoint-audience-registry.md`](./qa-g1-b-endpoint-audience-registry.md)（PASS WITH GAPS）、[`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md) §11、ADR-0021、契约 [`phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md) §11
- 复评日期：2026-12-01（Asia/Shanghai）
- 授权：Human 指定「复评 G1-B 的 C2/C3/C5；只读，不改代码/配置，不部署不 push（提交本报告除外，允许 fast-forward push）」
- 复评方法：`git show` 差异审阅 → 独立读码（生产路径逐行）→ 文档与代码/配置逐条比对 → 仓库外独立探针（不改仓库文件）→ 复跑相关测试与 `tsc`
- 复评人：SEC Agent
- 环境：Windows / pwsh 7；node 全路径 `C:\Program Files\nodejs\node.exe`（v24.19.0）；`tsx` 取自 `governance/node_modules`；工作目录 `governance/`

> **2026-12-01 整改关闭更新（O-3 / O-4）**：C2 / C3 / C5 三项 SEC 前置整改**已完成**（原签核结论不变：代码与测试 PASS）。本次只做两项小整改：O-3 收窄契约 §11.6 L2 的「审计不折叠」口径（RIT scope 预检场景不成立），O-4 补 `hasRoute` 抛异常的仓库测试。O-1 / O-5 / O-6 / O-7 **仅观察**、O-8 **未复现**；C1 / C4 未做，`RUNTIME_IDENTITY_MODE` 维持 `shadow`；G1-B 生产准入仍 **CONDITIONAL / NOT ADMITTED**。证据与提交见 §12。
>
> **2026-12-01 Developer 整改登记（G1-OL，非 SEC 复评）**：本报告 §11 的 O-1 / O-5 / O-6 / O-7
> 与威胁模型 L3 已由开发者卡 **G1-OL** 整改（代码 + 测试 + 文档，未部署、未切 enforce）：
> L3 会话关联只采信「已验签 token + SessionManifest 复核」、O-1 `requestIdTag` 非明文关联与
> `details` 展开顺序、O-5 未路由拒绝行数窗口限速（20/60s，401 不变）、O-6 query 脱敏/截断策略、
> O-7 记录为**应用层 NOT POSSIBLE**（414 在路由器层发生、钩子不执行）。
> 口径见契约 §11.7，证据见 [`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md) §12。
> **本登记不改变 SEC 原评审结论**；观察项是否关闭仍以 SEC 复评/签核为准。

## 1. 结论

| 层面 | 结论 |
|---|---|
| **C2（威胁模型口径）** | **PASS（SEC 前置整改完成，2026-12-01）**：契约 §11.6 与 ADR-0021 的 L1/L2/M1/L3 与代码/配置语义逐条一致（§5）；O-3 措辞已收紧（RIT scope 预检场景审计记录不保证不折叠，§12.1） |
| **C3（受众拒绝审计输入边界）** | **PASS（SEC 前置整改完成，2026-12-01）**：512/256 边界在统一入口生效；未路由/非规范路径 `resource` 为常量、`details.routeTemplate=null`、`requestUrl` 截断且带标记；超长 URL 不改变 401 拒绝语义、不构成审计注入；`resource` 的模板只来自注册表/Fastify 路由注册（§3、§4、§6，探针 A/B/C/D） |
| **C5（`hasRoute` fail-closed）** | **PASS（SEC 前置整改完成，2026-12-01）**：缺失 / 非函数 / 抛异常三种情况都导致启动失败；O-4 已补 throw 仓库用例（4/4，§12.2） |
| **拒绝语义 / RIT audience / mTLS / shadow** | **PASS**：本次提交只改审计输入，未改鉴权判定；复跑 `p1-7b`(16/16)、`p17-rit-pep`(15/15)、`p1-16`(19/19)、`p1-runtime-resolve`(35/35) 全绿，401/403 错误码逐字不变 |
| **G1-B 生产准入** | **CONDITIONAL（不变）**：C1（`RUNTIME_IDENTITY_MODE=enforce`）与 C4（AC7/AC8 部署窗口）**NOT RUN**；本次未部署、未改配置、未切 gate |
| **总体** | **CONDITIONAL / NOT ADMITTED（不变）**：C2/C3/C5 三项整改**完成（2026-12-01）**；生产准入仍需 C1/C4；O-1/O-5/O-6/O-7 仅观察、O-8 未复现 |

> 一句话：**C2/C3/C5 三项整改已完成并关闭 O-3/O-4；但这仍然不等于可以上生产——C1/C4 未做，O-1/O-5/O-6/O-7 仍是观察项。**

## 2. Human 验收 checklist（逐项 + 证据）

> 图例：`[x]` 通过（附证据）；`[ ]` 未通过/未覆盖（附缺陷编号）；「证据」列给出测试名、探针项或「文件:行」。

### 2.1 C3：截断 512/256、可预测/可审计、超长 URL 不影响 401、无审计注入、resource 来源可信

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| C3-1 | 512/256 截断发生在**统一入口**（`audit-input.ts`） | `[x]` | 常量与截断函数集中在 `governance/src/runtime-identity/audit-input.ts:20-58`；受众拒绝审计的**唯一**汇聚点是 `recordRuntimeAudienceDenialAudit`，其内部统一调用 `boundAuditUrl` / `boundAuditResource`（`pep.ts:224-246`）；全仓库该函数只有 2 个调用点（`global-runtime-auth.ts:118`、`pep.ts:345`）。enforce 拒绝路径的 `resource` 同样限长（`pep.ts:278`）。 |
| C3-2 | 截断**可预测**（确定性规则，不拆分代理对） | `[x]` | `truncateBounded` 保留 `max-1` code unit + `…`，高代理项则再让位 1 个（`audit-input.ts:33-40`）。探针：512/511 边界、代理对跨界时结果 511（≤512）且无孤立高代理项（`probe-c3.mjs` C/C0）。 |
| C3-3 | 记录 **truncation 标记** | `[x]` | `details.requestUrlTruncated=true` 仅在确实超限时写入（`pep.ts:226-228, 243`）。生产装配断言：3KB 未路由 URL → `requestUrlTruncated=true`（`p1-7b-bearer-rit.test.mjs`「G1-B 默认策略」用例）；短 URL 不误标（7KB 端到端探针未运行，见 §8.1；该分支由 `pep.ts:226` 长度比较逻辑 + 单元用例「恰好等于上限原样保留」共同覆盖）。 |
| C3-4 | 记录**长度**信息 | `[x]` | 截断后长度恒 ≤512（代理对场景 511）；`resource` 恒 ≤256。**原始长度未记录**（无法区分 600B 与 12KB）→ O-2 建议补 `requestUrlOriginalLength`。 |
| C3-5 | 超长 `requestUrl` **不改变鉴权结果（必须 401 不变）** | `[x]` | ①生产装配：`GET /__sec-l4/<2048a>?q=<1024b>` → **401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`** 且落审计（`p1-7b` 新增断言，本次复跑 16/16 通过）；②探针 A：9 类 4–8KB URL（含 `%72esolve`、`//`、尾斜杠、`%00`、绝对形式、超长 query）受众**恒为默认 `eaagp-gateway`**，与 URL 长度/内容无关；③探针 A2：已登记端点受众只由「METHOD+模板」决定（6/6）；④探针 D：真实 HTTP 下 7KB URL 可达应用并按应用逻辑拒绝，20KB 在 Node 请求行上限（~16KB）前被 431——该天花板与受众无关，不改变语义。 |
| C3-6 | 超长 URL **不造成审计注入** | `[x]` | ①未路由/非规范路径 `resource` 为常量 `METHOD unrouted`（`audit-input.ts:27, 78-85`），探针断言 `resource` 不含 payload（A1/B）；②`details` 经 `JSON.stringify` 入 `jsonb`，审计写库为**参数化** INSERT（`audit.ts:71-76, 172-193`），无 SQL 注入面；③`requestUrl` 先截断再入库（≤512），query 越过截断点不会被写入（`probe-c3.mjs` C）。 |
| C3-7 | `resource` **严格由固定 METHOD + 路由模板**生成 | `[x]` | `endpointAudienceAuditResource` 只拼接 `METHOD + routeTemplate`，模板为 `null` 时用常量（`audit-input.ts:78-85`）；全局门改用该 helper（`global-runtime-auth.ts:123, 131`），替换原先 `${req.method} ${resolution.path ?? req.url}`。 |
| C3-8 | 模板来自**可信路由注册**（Fastify `routeOptions.url`） | `[x]` | 权威键是 `req.routeOptions?.url`（`global-runtime-auth.ts:79-84`）；`REGISTERED` 模板必须**精确命中**注册表常量（`audience-registry.ts:211-223`）。探针 B：真实 Fastify 下 6 类参数/编码/query 变体（含 `%2e%2e%2f`、中文、query 中的 payload）捕获到的 `routeOptions.url` **恒等于注册常量**（如 `/api/v1/nodes/:id/heartbeat`）。 |
| C3-9 | 不被用户 **URL/path/query** 控制 | `[x]` | 未路由时 `resolution.path` 虽为严格规范化的原始路径，但 helper 按 `reason` 丢弃（`audit-input.ts:70`），返回 `null` → `resource='POST unrouted'`；`routeTemplate` 同为 `null`（`global-runtime-auth.ts:131`）。探针 A1/B 断言 `resource` 不含 90/2000 字符参数、不含 query、不含 payload；404 时模板为 `null` 且 `onRequest` 仍执行（否则审计被绕过）。 |
| C3-10 | route-PEP（`authorizeRuntimeOperation`）`resource` 的边界说明 | `[x]`（附事实说明） | 该路径 `resource` 是**业务资源标识**而非模板：`node:<id>` / `runtime-instance:<id>` / `mcp:<server>:<tool>` / `erp-mcp:tools/call` / `qms-mcp:tools/call`（`fleet-v1.ts:597,688`；`gateway.ts:690`；`erp-mcp-http.ts:322`；`qms-mcp-http.ts:512`）。其中 `mcp:<server>:<tool>` 与 `node:<id>` 可含**请求体/路径参数**（调用方可控文本），本次统一截断到 ≤256（`pep.ts:278`）。**不含 query、不参与鉴权**；与 C3 的「端点受众门 resource 只存模板」不是同一条路径（见 O-1）。 |

### 2.2 未路由请求（`METHOD unrouted`）的审计字段

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| UN-1 | 仍有 **request / correlation ID** | `[x]`（弱，O-1） | 全局门把 Fastify `req.id`（`index.ts:104` `genReqId: randomUUID`）传给审计（`global-runtime-auth.ts:124`）；但 `runtime_audit_event` **无 `request_id` 列**，`requestId` 仅用于内容寻址 `event_id` 摘要（`audit.ts:134-148`），明文 requestId 不落库、不落 `details`。→ 关联存在（`event_id = ra_<digest>`），但需由 requestId+actor+action+resource 重算才能反查（O-1）。 |
| UN-2 | 仍有**拒绝原因** | `[x]` | `reason_code=RUNTIME_IDENTITY_AUDIENCE_MISMATCH`、`details.error`、`details.resolutionReason='UNROUTED'`、`details.audienceGate='endpoint-registry'`、`details.resolvedAudience`（`global-runtime-auth.ts:125-134`）。`p1-7b` 按 `resolutionReason` 精确取行成功。 |
| UN-3 | 仍有**必要原始请求关联（截断）** | `[x]` | `details.requestUrl` ≤512 + `requestUrlTruncated=true`（`pep.ts:225-243`）；`details.routeTemplate=null` 用于区分「无模板」而非「空模板」（`audit-input.ts:66-72`）。注意：`resource` 不再含路径，因此**唯一路径证据是截断后的 requestUrl**（O-2/O-6）。 |
| UN-4 | 这些字段**不参与权限判断** | `[x]` | 受众由 `resolveEndpointAudience` 决定，只用 `req.method` + `routeOptions.url`（模板）选择；`url` 仅用于 `path`/`reason` 诊断（`audience-registry.ts:204-243`）。审计字段（requestId/resource/requestUrl/details）写入后不被读取回判定；`resource` 只进审计与 `event_id` 摘要（`audit.ts:134-148`）。探针 A/A2 与代码路径一致。 |

### 2.3 C2：契约 §11.6 / ADR-0021 与实际 gateway 配置、代码语义一致

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| C2-1 | 契约有 §11.6，覆盖 L1/L2/M1/L3 | `[x]` | `docs/contracts/phase2-p1-runtime-identity-audit.md:386-403`（标题层级核对：§11.5=受众拒绝审计、§11.6=威胁模型边界、§12.1=整改登记，均存在）。 |
| C2-2 | ADR-0021 同步威胁模型 + 整改登记 + 状态行 | `[x]` | `docs/adr/0021-endpoint-audience-registry.md`「威胁模型边界（L1/L2/M1/L3）」表与「SEC 评审整改」节；状态行标注 CONDITIONAL/未准入。 |
| C2-3 | **L1（受众由签发端选择）** 与签发代码一致 | `[x]` | `routes.ts:193` `body.audience ?? 'eaagp-gateway'` → `authority.ts:226` `aud: input.audience ?? 'eaagp-gateway'`，`:240` 用 `audience: claims.aud` 走允许集校验（`claims.ts:277-284`，越界 → `RUNTIME_IDENTITY_INVALID`/422）。即「允许集内自选、越界拒绝」，与文档一致。 |
| C2-4 | **L2（gateway/ERP/QMS/心跳共用受众）** 与注册表/scope 一致 | `[x]` | 注册表 5 个 `eaagp-gateway` 条目 + 1 个 resolve（`audience-registry.ts:68-117`）；ERP/QMS 用 `requiredScope: 'erp.tool.invoke' / 'qms.tool.invoke'`（`erp-mcp-http.ts:321-323`、`qms-mcp-http.ts:512-513`），网关用 `requiredAnyScope: RUNTIME_IDENTITY_TOOL_INVOKE_SCOPES`（`gateway.ts:691`）。 |
| C2-5 | **M1（mTLS 分支 + shadow 不强制）** 与配置/代码一致 | `[x]` | mTLS 分支在 RIT 分支之前 `return`（`global-runtime-auth.ts:54-70` vs `:77`）；`tlsServerOptions` 为 `requestCert:true, rejectUnauthorized:false`（`tls.ts:13` 行）；生产配置只要求 `MTLS_REQUIRE_CLIENT_CERT=true` + `MTLS_CA_FILE`（`production-config.ts:10-11`），不构成传输层强制；路由级默认 `shadow` 折叠（`pep.ts:51-53, 344-363`）。与 §11.6 M1 表述逐条一致。 |
| C2-6 | **L3（审计缺会话关联）** 与 actor/claims 代码一致 | `[x]` | `runtimeAuditActorOfVerifiedToken` 固定 `sessionId/taskId/grantId/delegatedBy: null`（`pep.ts:153-167`）；`aud` 越界分支只给 `details.aud/allowed`（`claims.ts:280-284`），`tokenAudience` 仅在同端点不匹配分支给出（`claims.ts:286-290`）。 |
| C2-7 | 引用编号自洽（§11.5/§11.6/§12.1） | `[x]` | 变更记录行（`phase2-p1-runtime-identity-audit.md:276`）引用的三个小节均存在；ADR 与契约对 L1/L2/M1/L3 编号、结论一致。 |
| C2-8（附加项，非 Human 指定口径） | 表述精确性（「shadow 下 scope 拒绝同样折叠响应（审计不折叠）」） | `[x]`（O-3 已关闭，2026-12-01） | 契约 §11.6 L2 与 ADR-0021 L2 已收窄为：shadow 下 scope 拒绝折叠响应，但 **RIT scope 预检场景下审计记录不保证不折叠**（scope 预检拒绝不写 `runtime_audit_event`；`shadowFolded` 只覆盖受众拒绝）。见 §12.1。 |

### 2.4 C5：`hasRoute` 缺失 / 非函数 / 抛异常均启动失败；测试是否真覆盖

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| C5-1 | `hasRoute` **缺失** → 启动失败 | `[x]` | 实现：`audience-registry.ts:344-350`（非函数即 push problem）；测试：`g1b-hasroute-failclosed.test.mjs` 用例 1（本次 6/6 复跑通过）；探针 `probe-c5-throw.mjs` c5-missing。 |
| C5-2 | `hasRoute` **非函数** → 启动失败 | `[x]` | 测试用例 2（`true`）；探针补测 `'yes'` / `null` / `{}`（4 例）均抛错。 |
| C5-3 | `hasRoute` **抛异常** → 启动失败 | `[x]`（行为 + 测试，O-4 关闭） | 探针 c5-throws：异常穿透 `assertEndpointAudienceRegistry` → `buildGovernanceApp`（`index.ts:200`）启动失败；仓库新增用例「C5：hasRoute() 抛异常 → 异常穿透，启动失败（不得降级运行）」（§12.2）。 |
| C5-4 | 测试**真覆盖**三类情况 | `[x]` | 仓库测试 **4/4** 覆盖：缺失、非函数、真实 Fastify 不误报、**抛异常 → 启动失败**（§12.2）。 |
| C5-5 | 真实 Fastify 不误报 | `[x]` | 测试用例 3（真实实例 + 全路由装配通过）；探针 c5-real-fastify；生产装配回归 `p1-7b`/`p1-runtime-resolve` 全绿。 |
| C5-6 | 失败传播到启动（不是静默 warn） | `[x]` | `assertEndpointAudienceRegistry(app)` 在模块注册完成后调用且不捕获（`index.ts:199-201`），抛错即 `buildGovernanceApp` 失败；`hasRoute` 返回 `undefined` 视为路由缺失（探针 c5-undefined-return）。 |

### 2.5 复跑与语义不变性

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| SV-1 | 相关测试复跑通过 | `[x]` | §8 表：11/11、15/15、19/19、16/16、14/14、14/14、35/35、6/6，全部 exit 0。 |
| SV-2 | `tsc` 0 error | `[x]` | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` → exit 0。 |
| SV-3 | 拒绝语义未变（401/错误码/响应形状） | `[x]` | 差异只涉及审计入参（`global-runtime-auth.ts:123,131`、`pep.ts:225-243,278`），响应分支未改；`p1-7b` 断言 401 + `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`；`shadowFolded` 逻辑未改（`pep.ts:344-363`）。 |
| SV-4 | RIT audience 行为未变（RI-03/RI-03b） | `[x]` | `p17-rit-pep` 15/15（含 RI-03、RI-03b）。 |
| SV-5 | mTLS 行为未变 | `[x]` | 提交未触及 `tls.ts`/mTLS 分支；`p1-7b` 纯 Bearer 与 human token 用例全绿。 |
| SV-6 | shadow 折叠行为未变 | `[x]` | `p17-rit-pep` shadow/enforce 用例、`p1-7b`「真实 route-PEP（shadow）」用例通过。 |
| SV-7 | 未部署、未改配置、未切 enforce | `[x]` | 提交仅 11 个文件：3 份文档 + 5 个 `governance/src` + 3 个测试（§7）；无 `.env.prod`/compose/镜像/生产 gate 变更。 |

## 3. C3 详细核查：统一入口、边界与可审计性

### 3.1 入口与调用面

```
全局门 onRequest
  └─ resolveEndpointAudience()                        audience-registry.ts:204-243
  └─ 失败且 code=AUDIENCE_MISMATCH
       └─ recordRuntimeAudienceDenialAudit()          pep.ts:211-251   ← 唯一汇聚点
            ├─ resource = endpointAudienceAuditResource(resolution)   global-runtime-auth.ts:123
            ├─ requestUrl = boundAuditUrl(req.url)   ≤512 + 标记       pep.ts:225-228
            └─ resource = boundAuditResource(...)    ≤256             pep.ts:233
路由 PEP（enforce 拒绝）
  └─ authorizeRuntimeOperation().deny()               pep.ts:267-302
       └─ resource = boundAuditResource(options.resource ?? action)  pep.ts:278
```

- 全仓库 `recordRuntimeAudienceDenialAudit` 仅 2 个调用点（`global-runtime-auth.ts:118`、`pep.ts:345`），均受同一限长逻辑约束；不存在第三条绕过路径（grep 复核）。
- 受众拒绝的**长度**边界集中在统一入口；`resource` 的**内容规则**（模板/常量）由 `audit-input.ts` 的 helper 实现、在全局门调用点使用（O-1 建议进一步内聚）。

### 3.2 「`resource` 只存模板/常量」的等价证明

| 判定结果 | `resolution.path` | `routeTemplate`（审计） | `resource` | 是否含用户输入 |
|---|---|---|---|---|
| `REGISTERED` | Fastify 模板 = 注册表常量 | 模板 | `METHOD <模板>` | 否（模板为代码常量，探针 B 验证参数/编码/query 不污染） |
| `ROUTE_NOT_REGISTERED` | Fastify 模板（已路由但未登记） | 模板 | `METHOD <模板>` | 否（同上） |
| `UNROUTED` | **严格规范化的原始路径**（攻击者可选） | `null`（helper 丢弃） | `METHOD unrouted` | 否 |
| `NON_CANONICAL_PATH` | `null` | `null` | `METHOD unrouted` | 否 |

> 关键点：`UNROUTED` 时 `resolution.path` **确实**是调用方选了路径（只是去掉了 query/编码/控制字符），修复前它直接进 `resource`；`endpointAudienceAuditRouteTemplate` 用 `reason` 把它挡在审计之外（`audit-input.ts:66-72`）。这是本次 C3 的实质修复点，非仅截断。

### 3.3 超长 URL 为什么不改变鉴权结果（结构论证 + 探针）

1. 受众只由 `method + routeOptions.url` 决定；`url` 仅参与 `normalizedUrlPath` 诊断（`audience-registry.ts:204-243`）。
2. 无路由模板时受众**恒为** `ENDPOINT_AUDIENCE_DEFAULT`（gateway）——与 URL 内容/长度无关。
3. 因此「resolve 受众 RIT 打未路由/超长路径」必然 `AUDIENCE_MISMATCH` → 401；`requestUrl` 只影响**审计行内容**，不回流判定。
4. 传输层天花板：7KB URL 可达应用；>~16KB 被 Node 以 431 拒绝（先于应用），该行为对任何身份/受众一致（探针 D）。

## 4. 未路由请求的审计字段核对（`METHOD unrouted`）

| 字段 | 现状 | 判定 |
|---|---|---|
| `action` | `runtime.endpoint.audience` | 固定，可聚合 |
| `resource` | `GET unrouted`（常量） | 无用户输入 |
| `reason_code` | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | 可辨识 |
| `details.audienceGate` | `endpoint-registry` | 区分 gate/route |
| `details.resolutionReason` | `UNROUTED` / `NON_CANONICAL_PATH` | 区分 404 与不可规范化 |
| `details.routeTemplate` | `null` | 不泄露路径 |
| `details.resolvedAudience` / `expectedAudience` / `tokenAudience` | 受众名 / 已验签 token 的 `aud` | 来自签名 token（L3 附注保留） |
| `details.requestUrl` | 原始 URL（含 query）≤512 + `requestUrlTruncated` | 唯一路径证据（O-2/O-6） |
| request/correlation ID | `req.id`（`randomUUID`）→ `event_id` 内容寻址；**无 `request_id` 列/明细** | 弱关联（O-1） |
| 是否参与权限判断 | 否（审计只写不读） | 通过 |

## 5. C2 详细核查：文档口径 vs 实际 gateway 配置/代码

逐条比对见 §2.3。补充事实核对：

- **签发面**：`POST /api/v1/runtime/identity/token` 的 `audience` 可自选（允许集内），越界在 claims 校验被拒（`claims.ts:277-284`）——文档 L1「任何已登记节点/服务都能取得另一受众」在 mTLS 签发前提下成立。
- **共享受众**：注册表 5 个 gateway 条目（gateway/ERP/QMS/两心跳），ERP↔QMS 隔离来自 scope + PDP，不是受众——文档 L2 与代码一致；文档同时明确「不新增受众条目」，与设计意图一致。
- **mTLS + shadow**：mTLS 分支优先 `return`（不带 RIT 也返回），路由级在默认 `shadow` 下折叠响应；`MTLS_REQUIRE_CLIENT_CERT` 只要求配置 CA，`rejectUnauthorized:false` 不构成传输层强制——文档 M1 的三处事实全部核实（`global-runtime-auth.ts:54-70`、`pep.ts:51-53`、`tls.ts:13`、`production-config.ts:10-11`）。
- **L3**：受众拒绝 actor 无会话字段、越界 `aud` 无 `tokenAudience`——与 `pep.ts:153-167`、`claims.ts:280-290` 一致。
- 结论行「AC2 的隔离结论只在纯 Bearer 全局门或 enforce 下成立」与上一轮 SEC 结论一致，未被夸大。

## 6. C5 详细核查

- 实现把 `hasRoute` 取用提到循环外，非函数即记 problem 并抛错（`audience-registry.ts:341-350, 364-366`）。
- 三种失败形态：缺失/非函数（有测试）、抛异常（异常穿透 → 启动失败，无测试）、返回 falsy（视为路由缺失，探针覆盖）。
- 真实 Fastify 5.12.7 下 `hasRoute({method,url})` 对模板参数路由返回 true，不误报（测试 + 探针）。
- 生产装配调用点不捕获异常（`index.ts:199-201`）→ 断言失败 = 启动失败，符合 fail-closed。

## 7. 提交 diff 摘要（`443e6d3`）

基线 `443e6d3` 的父提交为 `cb28d25`；本次提交 **11 files changed, 435 insertions(+), 11 deletions(-)**。

| 文件 | +/− | 变更性质 | 关键点 |
|---|---|---|---|
| `governance/src/runtime-identity/audit-input.ts`（新增） | +85/−0 | 新增纯函数模块 | 512/256 常量、`truncateBounded`（代理对安全）、`boundAuditText/Url/Resource`、`endpointAudienceAuditRouteTemplate/Resource`（未路由 → `null`/`unrouted`） |
| `governance/src/runtime-identity/pep.ts` | +11/−3 | 审计入参限长 | `requestUrl` ≤512 + `requestUrlTruncated`；`resource` ≤256（受众拒绝 + enforce 拒绝两处）；**不改判定** |
| `governance/src/global-runtime-auth.ts` | +5/−2 | 审计入参来源 | `resource`/`routeTemplate` 改用 helper（去掉 `?? req.url` 回落） |
| `governance/src/runtime-identity/audience-registry.ts` | +11/−2 | 启动断言 | `hasRoute` 非函数 → problem（fail-closed）；行为对真实 Fastify 不变 |
| `governance/src/runtime-identity/index.ts` | +2/−0 | 导出 | 导出 `audit-input.ts` |
| `governance/test/g1b-audit-input-bounds.test.mjs`（新增） | +83/−0 | C3 单测 | 3 例：未路由/非规范常量、512 截断+代理对、256 上限 |
| `governance/test/g1b-hasroute-failclosed.test.mjs`（新增） | +52/−0 | C5 单测 | 3 例：缺失、非函数、真实 Fastify 不误报 |
| `governance/test/p1-7b-bearer-rit.test.mjs` | +22/−0 | 生产装配断言 | 3KB 未路由 URL → 401 不变；`resource='GET unrouted'`；`routeTemplate=null`；`requestUrl`≤512 且 `requestUrlTruncated` |
| `docs/contracts/phase2-p1-runtime-identity-audit.md` | +52/−2 | C2/C3 契约 | §11.2 断言补充、§11.5 审计输入边界、**新增 §11.6 威胁模型边界**、§12.1 整改登记、变更记录 |
| `docs/adr/0021-endpoint-audience-registry.md` | +35/−1 | C2 ADR | 状态行、决策 8/9、威胁模型边界表（L1/L2/M1/L3）、SEC 整改节 |
| `docs/ops/g1-b-endpoint-audience-registry.md` | +77/−1 | 证据 | 新增 §11 整改说明 + 复跑证据表 |

**未出现的变更**（已核对）：无 `.env*`、compose、Dockerfile、镜像、生产 gate、`RUNTIME_IDENTITY_MODE` 默认值、mTLS/TLS 代码、PDP 代码改动；无新依赖。

## 8. 测试命令与实际结果（本次复跑）

环境：`cd governance`；`$node = "C:\Program Files\nodejs\node.exe"`（v24.19.0）。

| # | 命令 | 结果 |
|---|---|---|
| 1 | `& $node --import tsx --test test/g1b-audit-input-bounds.test.mjs test/g1b-hasroute-failclosed.test.mjs` | **6/6 pass**，0 fail，exit 0 |
| 2 | `& $node --import tsx --test test/g1b-endpoint-audience-registry.test.mjs` | **11/11 pass**，exit 0 |
| 3 | `& $node --import tsx --test test/p17-rit-pep.test.mjs` | **15/15 pass**（RI-03 / RI-03b 在内），exit 0 |
| 4 | `& $node --import tsx --test test/p1-16-qms-mcp-http.test.mjs` | **19/19 pass**，exit 0 |
| 5 | `& $node --import tsx --test test/p1-7b-bearer-rit.test.mjs` | **16/16 pass**（含新增 C3 生产装配断言），exit 0 |
| 6 | `& $node --import tsx --test test/p17-rit-authority.test.mjs` | **14/14 pass**，exit 0 |
| 7 | `& $node --import tsx --test test/p17-rit-token.test.mjs` | **14/14 pass**，exit 0 |
| 8 | `& $node --import tsx --test test/p1-runtime-resolve.test.mjs` | **35/35 pass**，**exit 0（I6 未复现）** |
| 9 | `& $node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0（0 error）** |

与提交信息声明的数字逐项一致（g1b 11/11、p1-runtime-resolve 35/35、p1-7b 16/16、p17-rit-pep 15/15、p1-16 19/19、新增 6/6、tsc 0）。

### 8.1 仓库外独立探针（未修改仓库任何文件）

| 探针 | 命令 | 结果 |
|---|---|---|
| C5 fail-closed | `& $node --import tsx %TEMP%\sec-g1b-probe-443e6d3\probe-c5-throw.mjs` | 8 项全部 PASS：缺失/`'yes'`/`null`/`{}`/`true`/抛异常/返回 `undefined` 均启动失败；真实 Fastify 不误报 |
| C3 受众与模板来源 | `& $node --import tsx %TEMP%\sec-g1b-probe-443e6d3\probe-c3.mjs` | A1/A2/B/B0/B0b/C/C0/D 全部 PASS：9 类 4–8KB URL 受众恒默认；6 类变体 `routeOptions.url` 恒为注册模板；参数长度 100→200、101→414；3000 字符 404 仍执行 `onRequest`；7KB 真实 HTTP 可达并 401、20KB → 431 |
| C3 端到端（7KB + 真实 Postgres） | 同目录 `probe-c3-e2e.mjs` | **NOT RUN**：环境限制——`embedded-postgres` 的 `initdb` 无法在 workspace 之外创建数据目录（`Permission denied`），按「只读、不写仓库」约束未改为仓库内临时目录，故放弃该探针；3KB 端到端已由仓库内 `p1-7b` 生产装配用例覆盖 |

> 探针只引用仓库 `node_modules` 与 `src/*.ts`（`file:///E:/work/deepseek%20harness/...`），运行文件位于 `%TEMP%`，不写入仓库。

## 9. 观察项与残余风险（均不阻塞本次签核）

| ID | 级别 | 观察项 | 建议 |
|---|---|---|---|
| **O-1** | 低（加固） | `recordRuntimeAudienceDenialAudit` 只保证**长度**边界；「`resource` 只存模板」靠全局门调用点使用 helper 保证。且 `details` 展开顺序为 `...bounded 字段, ...input.details`（`pep.ts:237-245`），未来的调用方可覆盖 `requestUrl`；`requestId` 明文不落库（仅派生 `event_id`）。 | 统一入口改为接收 `resolution` 并自行构造 `resource`；`input.details` 先展开、bounded 字段最后展开；`details.requestId` 或新增列落明文 requestId。 |
| **O-2** | 低 | 未记录原始 URL 长度（`requestUrl` 被截断后无法区分 600B / 12KB）。 | `details.requestUrlOriginalLength`（整数，不泄露内容）。 |
| **O-3** | 文档 | **已关闭（2026-12-01）**：契约 §11.6 L2「shadow 下 scope 拒绝同样折叠响应（审计不折叠）」对 **RIT scope 预检**不成立（不写 `runtime_audit_event`）。现表述已明确 **RIT scope 预检场景下审计记录不保证不折叠**（§12.1）。 | 已完成：契约 §11.6 L2 + ADR-0021 L2 同口径。 |
| **O-4** | 覆盖 | **已关闭（2026-12-01）**：C5 已补「`hasRoute` 抛异常 → 启动失败」的仓库用例（4/4，§12.2）。 | 已完成。 |
| **O-5** | 残余 | C3 只限制了**每行字节数**；未路由拒绝的**行数**仍随请求数增长（`requestId` 每次唯一 → 一行一事件）。L4 的存储放大被压缩约 10–30 倍，但未消除。 | 另立卡：拒绝审计采样/限流，或对同 actor+unrouted 做窗口聚合。 |
| **O-6** | 低（隐私） | `details.requestUrl` 保留调用方 query 前 512 字符（如 `?token=`/`?q=`），预存在行为，本次未脱敏。 | 后续对 query 做键名脱敏或整体剥离。 |
| **O-7** | 信息 | Fastify `maxParamLength=100`：参数型路由（心跳 `:id`）超长参数在**路由器层**直接 414，`onRequest`/受众门不执行（`node_modules/fastify/fastify.js:670-693`），因此不产生审计行。不构成绕过（方向是拒绝），但「超长参数请求」无审计覆盖。 | 记录；如需覆盖，另卡在 414 分支加可观测性。 |
| **O-8** | 信息 | 上一轮 I6（`p1-runtime-resolve` runner 不退出）本次**未复现**（exit 0），仍保留观察，不据此关闭。 | 观察。 |

> **观察项口径（2026-12-01）**：**O-1 / O-5 / O-6 / O-7 仅观察**（低/信息级，不阻塞、不关闭）；O-2 建议未做；**O-8 未复现**，仅保留观察。本次不据此关闭任何观察项。

**未整改且仍在的上一轮项**（非本次范围）：C1（`RUNTIME_IDENTITY_MODE=enforce`）、C4（AC7/AC8 部署窗口）、I2（声明与路由绑定强度）、I3（`PUBLIC_PREFIXES` 前缀匹配）、I4（shadow 审计 best-effort 可观测性）、I5（`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未纳入生产配置断言）。

## 10. 判定与建议

1. **C2 / C3 / C5 三项整改判定 PASS**，并随 2026-12-01 小整改标记 **「SEC 前置整改完成」**；O-3 / O-4 已关闭（§12），O-1 / O-5 / O-6 / O-7 仅观察，O-2 建议未做。
2. **G1-B 生产准入结论维持 CONDITIONAL / NOT ADMITTED**：C1（enforce）与 C4（AC7/AC8 + Four-Eye 部署授权）仍未完成；本次提交未部署、未改配置、未切 gate，符合授权边界。
3. 若 Human 要求「C3 关闭」，当前证据已足够；若要求「L4 风险关闭」，建议同时接受 **O-5（行数膨胀）** 为残余风险或另立限流卡。
4. O-3 已随本次文档提交修正（§12.1），不影响代码签核。

## 11. 范围与真实性边界

**在范围内**：`443e6d3` 的全部代码/测试/文档差异（§7），以及为验证 C2 口径而读取的 `routes.ts`、`authority.ts`、`claims.ts`、`tls.ts`、`production-config.ts`、`pep.ts`（route-PEP）、`pep.ts`（PDP 记录）、`index.ts`、`audit.ts`、`db/migration-v59-phase2-runtime-identity.sql`。

**明确不在范围内**：`.env.prod`、compose、容器 env、生产 gate、部署/回滚（AC7/AC8）、真机 mTLS/真机纯 Bearer、`RUNTIME_IDENTITY_MODE=enforce` 切换、ERP/QMS 适配器真实后端。

**真实性边界**：

- RIT 均为进程内 **Ed25519 测试密钥**签发；Postgres 为 embedded-postgres；未连接生产。
- 未部署、未改任何配置；O-3/O-4 关闭提交只含文档与 1 个测试，提交后按授权 fast-forward push（不触发部署、不切 enforce）。
- 探针在 `%TEMP%` 运行且只读仓库文件；C3 端到端 7KB 探针因环境限制 **NOT RUN**（§8.1），3KB 端到端由仓库内生产装配测试覆盖。
- 本次未重跑 ERP/QMS 全量套件（`p07-erp-*` 等，未被本 diff 触及）；`pep.ts` 改动面由 `p17-rit-pep`(15)、`p1-16`(19)、`p1-7b`(16) 覆盖。

## 12. 整改关闭登记（O-3 / O-4，2026-12-01）

- 提交：本报告所在提交（`HEAD`；父提交 `2b5f190`；提交信息 `docs(sec): close G1-B C2/C3/C5 prerequisite remediation (O-3/O-4)`）。任务起点为 `0d2b475`，其上已有并行 00001481 运维文档提交（`9a6478a`/`ff5b9d5`/`2b5f190`，非本次改动）。基线 `443e6d3` 的 C2/C3/C5 代码整改未改变。
- 变更文件（5 个，均不含生产代码/配置）：契约 §11.6 L2、ADR-0021 L2（措辞）、`governance/test/g1b-hasroute-failclosed.test.mjs`（+1 用例）、本报告、`docs/ops/g1-b-endpoint-audience-registry.md` §11。
- 授权边界：**未**部署、**未**改 `.env.prod` / compose / 容器 env、**未**切 `RUNTIME_IDENTITY_MODE=enforce`、**未**开 `AUTH_DISABLED` / `ALLOW_ADMIN_ISSUE`、**未**改任何生产 gate。

### 12.1 O-3：契约 §11.6 L2 口径收紧（文档）

- 原表述「shadow 下 scope 拒绝同样折叠响应（审计不折叠）」对 **RIT scope 预检**不成立：`authorizeRuntimeOperation` 在 shadow 下只对 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` 写 `runtime_audit_event`（`pep.ts:344-361`）；scope 预检拒绝走 `allowed=true + shadowDeny`（`pep.ts:362-363`），**不写**审计行。
- 现表述（契约 §11.6 L2）：shadow 下 scope 拒绝同样折叠响应，但 **RIT scope 预检场景下审计记录不保证不折叠**——scope 预检拒绝不写 `runtime_audit_event`（`shadowFolded` 标记只覆盖受众拒绝），不能据此推断 scope 拒绝有可辨识审计。
- ADR-0021 L2 已同步同口径（仅措辞）。
- **不改**拒绝/折叠语义、**不改**代码。

### 12.2 O-4：`hasRoute` 抛异常用例（测试）

- 新增 `governance/test/g1b-hasroute-failclosed.test.mjs` 用例「C5：hasRoute() 抛异常 → 异常穿透，启动失败（不得降级运行）」。
- 构造方式：真实 Fastify 全路由装配 + 声明与注册表一致（本应通过），仅把 `hasRoute` 替换为抛 `hasRoute probe exploded`；断言 `assertEndpointAudienceRegistry` 抛该原始错误（异常穿透、未被吞掉、未降级为继续运行）。
- 结果：`g1b-hasroute-failclosed` **4/4 pass，exit 0**（原 3 + 新 1）。

### 12.3 复跑证据（2026-12-01，工作目录 `governance/`，node 全路径 `C:\Program Files\nodejs\node.exe` v24.19.0）

| 套件 / 命令 | 实际结果 |
|---|---|
| `g1b-hasroute-failclosed.test.mjs` | **4/4 pass**，exit 0 |
| `g1b-endpoint-audience-registry.test.mjs` | **11/11 pass**，exit 0 |
| `p1-runtime-resolve.test.mjs` | **35/35 pass**，exit 0（23s，runner 正常退出；I6 未复现） |
| `p1-7b-bearer-rit.test.mjs` | **16/16 pass**，exit 0 |
| `p17-rit-pep.test.mjs` | **15/15 pass**，exit 0 |
| `p1-16-qms-mcp-http.test.mjs` | **19/19 pass**，exit 0 |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0（0 error）** |

### 12.4 关闭后状态

| 项 | 状态 |
|---|---|
| **C2 / C3 / C5** | **SEC 前置整改完成（2026-12-01）**，可签核 |
| **O-1 / O-5 / O-6 / O-7** | **仅观察**（低/信息级，不阻塞、不关闭） |
| **O-2** | 建议（本次未做） |
| **O-3 / O-4** | **已关闭**（§12.1 / §12.2） |
| **O-8** | **未复现**（本次 `p1-runtime-resolve` 独立 plain run 23s exit 0），仅保留观察 |
| **C1（`RUNTIME_IDENTITY_MODE=enforce`）** | **NOT RUN**：`RUNTIME_IDENTITY_MODE` 维持 `shadow` |
| **C4（AC7/AC8 + Four-Eye 部署授权）** | **NOT RUN**：未部署 |
| **G1-B 生产准入** | **CONDITIONAL / NOT ADMITTED**（不变） |

## 13. 签署

- **结论：CONDITIONAL / NOT ADMITTED** —— C2/C3/C5 三项整改 **SEC 前置整改完成（2026-12-01）**；O-3/O-4 已关闭；G1-B 生产准入 **仍 CONDITIONAL（NOT ADMITTED）**，阻塞项为 C1/C4（部署授权范畴），`RUNTIME_IDENTITY_MODE` 维持 `shadow`。
- 无 High/Critical 缺陷；无生产代码/配置改动；无回归。
- 观察项：O-1 / O-5 / O-6 / O-7 仅观察，O-8 未复现（O-2 建议未做；O-3 / O-4 已关闭）。
- 报告路径：`docs/ops/sec-g1-b-remediation-review.md`
- 复评人：SEC Agent；日期：2026-12-01（Asia/Shanghai）
