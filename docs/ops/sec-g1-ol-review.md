# SEC 独立复评：G1-OL（L3 / O-1 / O-5 / O-6 / O-7）

> **复查后状态（2026-12-02）**：本报告 §6 的 **R-1**（限速键含 METHOD）、**R-2**（限速未抑制
> L3 会话 DB 读）与上轮建议 **O-2**（`requestUrlOriginalLength`）已在独立整改分支修复并复跑；
> 本报告结论保留为 2026-12-01 复评时点。最新口径见
> [`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md) §12.9 与契约
> [`phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md) §11.7.6。

- 复评类型：Security Engineering Review（Human 授权的**观察项整改复评**，只读：仅代码/测试审查与证据复核）
- 复评对象：commit `2c73c65`（`feat(sec): G1-OL close L3/O-1/O-5/O-6/O-7 - audience denial audit correlation and bounds`），父提交 `9247283`
- 复评基线：复评时 HEAD = `ac4e485`（`2c73c65` 之上两个 docs-only 提交：`cd12536`、`ac4e485`；`governance/` 内容与 `2c73c65` 一致，见 §8）
- 上游观察项：[`sec-g1-b-remediation-review.md`](./sec-g1-b-remediation-review.md) §9（O-1 / O-5 / O-6 / O-7）与 §11 威胁模型 L3
- 冻结口径：[`phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md) §11.6 L3 / §11.7；实现/证据登记：[`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md) §12
- 复评日期：2026-12-01（Asia/Shanghai）
- 授权与边界：**未部署、未切 `enforce`、未改 `.env.prod`/compose/生产 gate、未改代码与配置**；只新增本报告（及 ops 索引行）
- 环境：Windows / pwsh 7；node 全路径 `C:\Program Files\nodejs\node.exe`（v24.19.0，npm 11.17.0）；`tsx` 取自 `governance/node_modules`；工作目录 `governance/`
- 复评方法：`git show` 逐文件差异审阅 → 生产路径独立逐行读码 → 契约/ADR/实现三方比对 → **复跑 8 个指定套件 + tsc** → **仓库外独立探针**（`%TEMP%`，不修改仓库任何文件）→ 与上一轮 SEC 结论口径交叉核对

## 1. 结论

| 层面 | 结论 |
|---|---|
| **L3（受众拒绝审计的会话关联）** | **PASS（SEC 复核通过，关闭）**：仅采信「已验签 token + `SessionManifest` 全量绑定复核」的事实；未验证声明不落库（实测：声明 `sessionId`/`taskId` 在失败路径不出现在序列化行中）；`aud` 越界仍记录 `tokenAudience` + `tokenAudienceRegistered=false`。残余见 **R-7**（同租户/同资源下的跨会话误归属，继承既有 I2 绑定强度上限，不参与授权） |
| **O-1（`details` 展开顺序 + `requestId` 非明文）** | **PASS（SEC 复核通过，关闭）**：调用方 `details` 先展开、服务端事实后展开；`requestId` 明文不落库，`details.requestIdTag` 确定性、非明文、定长 36，文档反查命令与实现逐字一致（探针 C.1）。残余见 **R-3**（条件省略字段的覆盖面） |
| **O-5（未路由拒绝行数限速）** | **PASS（复核通过，附条件：接受「每键 20 行/60s」实际为「每 `(tenant, identity, METHOD unrouted)` 20 行/60s」）**：401/错误形状不变（生产装配实测逐条 401）；状态有界（1024 键）。残余见 **R-1**（方法维度使上限放大 ≥32×）与 **R-2**（限速不抑制 L3 关联的 DB 查询） |
| **O-6（`requestUrl` query 脱敏）** | **PASS（复核通过，关闭）**：脱敏与逐项截断先于整体 512 截断；`resource` 永不含 query；生产落库行实测无明文凭据。残余见 **R-5**（信息级：解码失败的敏感键回退原文；`?q=<凭据>` 本就按键名策略不脱敏） |
| **O-7（414 的应用层审计）** | **PASS as NOT POSSIBLE（结论成立，证据充分）**：生产装配未覆盖 `maxParamLength`/`frameworkErrors`（`index.ts:111` 为默认 Fastify 选项），路由器层 414 前应用层钩子全部不执行（2/2 实测）；`frameworkErrors` 的三项反对理由与代码/装配约定一致；414 仍照常拒绝，不构成绕过 |
| **enforce / shadow 审计共用与 401/503 语义** | **PASS**：两条路径调用**同一**审计入口（`pep.ts:451` / `pep.ts:548`，仅 `shadowFolded` 不同）；enforce 审计写失败仍 503（`pep.ts:470-474`）；shadow 审计失败不改变折叠；全局门对纯 Bearer 始终 fail-closed 401（与 mode 无关）。覆盖缺口见 **R-6**（新增 enforce 受众拒绝 503 分支无用例） |
| **本次复跑（代码/测试）** | **全绿且与提交信息逐项一致**：10/10、8/8、2/2、11/11、35/35、17/17、15/15、19/19，另 `g1b-hasroute-failclosed` 4/4；`tsc --noEmit` exit 0（§3） |
| **生产准入** | **NOT ADMITTED（不变）**：C1（`RUNTIME_IDENTITY_MODE=enforce`）与 C4（AC7/AC8 部署窗口 + 四眼部署授权）仍未完成；本次未部署、未改配置、未切 gate |
| **四眼窗口（2026-12-02）** | **不依赖 G1-OL，可按原计划执行**：G1-OL 只改审计输入/关联，不改鉴权判定、状态码、错误码与市场链（human JWT）路径；附条件见 §7 |
| **总体** | **PASS（整改复核通过）**：5 项观察项均已实质整改，无 High/Critical 缺陷，无回归，无授权面变化；10 项残余（R-1…R-10，其中 R-1/R-2 中低、R-3…R-7 低/信息级、R-8…R-10 口径与 API 表面）均不阻塞，建议 R-1/R-2 另立小卡。**生产准入仍 NOT ADMITTED（与 G1-OL 无关）** |

> 一句话：**G1-OL 的代码与测试通过独立复评，L3/O-1/O-5/O-6/O-7 可以关闭（O-5 附「20 × 方法数」上限口径）；但它既不是生产准入条件，也不改变生产准入结论——生产仍是 NOT ADMITTED，四眼窗口不需要等它，但窗口重建的 governance 会带上它（审计侧，无鉴权影响）。**

## 2. Human 验收 checklist（逐项 + 证据）

> 图例：`[x]` 通过（附证据）；`[!]` 通过但有残余（附残余编号）。证据列给出测试名、探针项或「文件:行」。

### 2.1 只采信已验签 facts；未验证声明不落库

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| L3-1 | actor 的 `sub`/`tenantId` 只来自**验签成功**的 token | `[x]` | `runtimeAuditTokenFacts()` 在 `verifyRuntimeIdentityToken` 成功后才返回（`pep.ts:185-215`）；失败回退 `runtime-audience-denied:*` 占位（`pep.ts:318`、`audit.ts` 的 `legacyRuntimeActorOf` 只读服务端写入的 `req.auth`）。用例：未验签 token → `actorFromVerifiedToken=false`、`correlationReason=TOKEN_UNVERIFIED`（`g1b-audit-denial-correlation` 用例 4） |
| L3-2 | 声明 `sessionId` 必须经 `SessionManifest` **全量复核**（复用 `bindRuntimeSession`） | `[x]` | `deriveRuntimeSessionCorrelationForAudit()` → `bindRuntimeSession()`（`authority.ts:498-535`、`:363-448`）：ACTIVE/租户/资源/租约/纪元/Grant/principal；`taskId` 另需 `task_run.session_id` 一致（`authority.ts:432`、`:339-357`）。真实 PostgreSQL 正例：`p1-runtime-resolve` G2 用例断言 `session_id/task_id/grant_id/delegated_by` 由 Manifest 派生 |
| L3-3 | 复核不通过 → actor 保持 null 且**声明值不落库** | `[x]` | `correlation=null → actor=actorBase`（`pep.ts:340-349`）；用例 2 断言序列化行不含 `SESSION_ID`、`task.unverified`；用例 3 断言不含 `u.attacker`；探针 P5.2（30 连发、会话不存在）→ 20 行全部 `sessionId=null` + `RUNTIME_SESSION_NOT_FOUND` |
| L3-4 | `aud` 越界时仍可从**已验签 payload** 记录 `tokenAudience` / `tokenAudienceRegistered=false` | `[x]` | `pep.ts:200-207`（读 payload，不校验白名单）、`:402-403`；用例 5；`p17-rit-pep` RI-03b 真实 PG 断言 `tokenAudience=eaagp-runtime-resolve`、`tokenAudienceRegistered=true`、`tokenJti` 以 `rit_` 开头 |
| L3-5 | 关联只用于排障，**不参与授权、不构成放行路径** | `[x]` | `deriveRuntimeSessionCorrelationForAudit` 无返回值被鉴权路径消费（仅 `pep.ts:340-349` 组装 actor）；`authorizeRuntimeOperation` 的放行判定在其之前完成（`pep.ts:508-536`） |
| L3-6 | 同租户/同资源但他主体会话的误归属 | `[!]` | 见 **R-7**：`bindRuntimeSession` 校验 principal 一致（仅在请求自报 `delegatedBy` 时比对，`authority.ts:415-420`），不绑定「会话属于该 token 的 node」；`market_session` 侧只有 `principal_user_id`（`session-store.ts:146`），无 node 绑定 → 审计可能把 A 的拒绝行归属到同租户同资源下 B 的 ACTIVE 会话（仅审计归属，不授权）。继承既有 I2「声明与路由绑定强度」 |

### 2.2 enforce / shadow 共用审计，但不改变 401/503 语义

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| SV-1 | enforce 与 shadow 受众拒绝走**同一**审计入口 | `[x]` | enforce：`pep.ts:448-474`；shadow：`pep.ts:547-571`；两者参数同构，仅 `details.shadowFolded` 为 `false`/`true` |
| SV-2 | enforce 审计写失败 → **503**（RI-12 不变） | `[x]` | `pep.ts:470-474` 抛 `RUNTIME_AUDIT_UNAVAILABLE`；`deny()` 捕获后以 503 形状返回（`pep.ts:492-502`）。覆盖缺口：**R-6**（现有 RI-12 用例用的是**受众匹配**的 gateway token，503 来自 handler 的 `gateway.ts:743-760`；不是新增的受众拒绝分支） |
| SV-3 | shadow 审计失败**不**改变折叠/放行 | `[x]` | shadow 分支不检查返回值（`pep.ts:548`，无 `if (!recorded)`）；`recordRuntimeAudienceDenialAudit` 自身吞掉写库异常并返回 `false`（`pep.ts:422-424`），不抛给 shadow 调用点 |
| SV-4 | 受众拒绝的 401 / 错误码 / 响应形状不变 | `[x]` | 差异只涉及审计入参与 `details`；`global-runtime-auth.ts:129` 仍 `reply.code(failure.status).send({ error: failure.toJSON() })`；`p1-7b` 生产装配 O-5 用例逐条断言 `401 + RUNTIME_IDENTITY_AUDIENCE_MISMATCH`；`p1-runtime-resolve`/`p1-16`/`p17-rit-pep` 全绿 |
| SV-5 | 纯 Bearer 全局门仍与 mode **无关**地 fail-closed | `[x]` | `global-runtime-auth.ts:111-130` 无 mode 分支（旧语义逐字保留），仅审计字段变化 |
| SV-6 | 未部署、未切 enforce、未改 gate/配置 | `[x]` | `git show --stat 2c73c65`：17 文件 = 5 文档 + 6 `governance/src` + 6 测试；无 `.env*`/compose/镜像/`RUNTIME_IDENTITY_MODE` 默认值/mTLS/TLS/PDP 变更；`runtimeIdentityMode` 默认仍 `shadow`（`pep.ts:64-67`） |
| SV-7 | 响应里的 `error.details.expectedAudience` 未被本次改动破坏 | `[x]` | 该字段来自 `claims.ts:285-288`（**响应** details），非审计 details；`deploy/p1-http-runtime-resolve-acceptance.mjs:261` 断言的是响应 details → 不受影响。审计行自 `2c73c65` 起不再写 `details.expectedAudience`（改由 `resolvedAudience` + `tokenAudience` 表达），仓库内无消费该审计字段的测试/脚本 |

### 2.3 O-1：`details` 顺序与 `requestId` 非明文

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| O1-1 | 调用方 `details` 先展开、服务端事实最后展开 | `[x]` | `pep.ts:393-419`：`...callerDetails` → `denialAggregation` → `resolutionDetails` → 服务端事实；探针 P3.1/P3.2：伪造 `resolutionReason`/`endpointId`/`matched`/`routeTemplate`/`resolvedAudience`/`tokenAudience`/`correlationVerified` 全部被覆盖 |
| O1-2 | `resource`/`routeTemplate`/`endpointId` 由入口按 `resolution` 自建 | `[x]` | `pep.ts:351-354, 376-384`；全仓库 `recordRuntimeAudienceDenialAudit` 只有 3 个调用点（`global-runtime-auth.ts:116`、`pep.ts:451`、`pep.ts:548`），全局门不再自行拼 `resource`（`global-runtime-auth.ts:118-127`） |
| O1-3 | `requestId` 明文不落库 | `[x]` | `runtime_audit_event` 无 `request_id` 列；明文仅参与内容寻址 `event_id`（`audit.ts:134-148`、`audit.ts:71-76` 参数化 INSERT）；`details` 只写 `requestIdTag`（`pep.ts:410`） |
| O1-4 | `requestIdTag` 确定性、非明文、可反查 | `[x]` | 域分隔 `eaagp/audit/request-id/v1`（`audit-input.ts:188-196`）；探针 C.1：契约 §11.7.2 的 `node -e` 命令输出与实现**逐字相等**（`rid_a5208d856325b6272a8be3394e456ecd`）；C.2：不含明文、定长 36；用例「O-1：requestIdTag 确定性…」 |
| O1-5 | 条件省略字段（`requestUrl*`、`denialAggregation`）的覆盖面 | `[!]` | 见 **R-3**：`req.url` 缺失时调用方 `details.requestUrl`/`requestUrlTruncated` 残留（探针 P3.4）；无 aggregation 时调用方 `details.denialAggregation` 残留（探针 P3.3）。现有两个调用点均不传这些键，实际不可利用；但契约「调用方不能覆盖这些字段」的表述过宽 |

### 2.4 O-5：限速不影响拒绝

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| O5-1 | 只对「路径空间无界」的拒绝限速 | `[x]` | `isUnboundedAudienceDenialResolution`：`UNROUTED`/`NON_CANONICAL_PATH` 且 `matched!==true`（`audit-input.ts:229-234`）；`pep.ts:356`；用例「O-5：限速只作用于未路由…」（已登记端点 3 条逐条写） |
| O5-2 | 超限只累加，下一窗口首行写聚合 | `[x]` | `audit-throttle.ts:88-121`；`pep.ts:361-369`；用例「O-5：…默认 20 行/60s」断言 20 行 + 聚合行 `suppressedCount=5` |
| O5-3 | **拒绝语义不变**（每条仍 401） | `[x]` | 生产装配实测：27 次未路由请求**逐条** `401 + RUNTIME_IDENTITY_AUDIENCE_MISMATCH`，行数恰好 +20（`p1-7b` O-5 用例，真实 embedded PostgreSQL）；helper 在被抑制时返回 `true`（「审计入口已处理」），enforce 的 `deny()` 因此不误判为审计失败 |
| O5-4 | 状态有界（防限速器被撑爆） | `[x]` | `RUNTIME_AUDIT_DENIAL_MAX_TRACKED_KEYS=1024` + 淘汰最早窗口键（`audit-throttle.ts:38, 71-81, 102`）；键用 `\u0000` 分隔（组件不含 NUL，无撞键） |
| O5-5 | 实际行数上限 | `[!]` | 见 **R-1**：键含 `METHOD`，方法由客户端选择且 Node 全部接受（探针 P1.3：32/32 非 400）→ 同一秒/同一主身份可写 `20 × 方法数` 行（探针 P1.4 实测 640 = 20×32）。方向正确、仍是有界，但契约「每键 20 行/60s」不应被读作「每主体 20 行/60s」 |
| O5-6 | 限速不抑制 L3 关联的 DB 查询 | `[!]` | 见 **R-2**：关联在准入之前执行 → 30 次未路由拒绝 = 30 次 `getSessionWithManifest`（3 SQL/次）+ 20 行 INSERT（探针 P5.1） |

### 2.5 O-6：query 脱敏不泄露

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| O6-1 | 敏感键值 → `[REDACTED]`，其余值 ≤64，整体 ≤512，顺序固定 | `[x]` | `audit-input.ts:110-136, 144-167`；用例「O-6：敏感 query 键…」「…逐项截断」「…脱敏在整体截断之前」；探针 P4：`to%6Ben`/`TOKEN`/`token`（无 `=`）/`auth[]`/`access-token`/`client_secret`/`X-Amz-Signature` 均命中 |
| O6-2 | 生产落库行无明文凭据 | `[x]` | `p1-7b` O-6 用例：`?token=super-secret-value` → 审计行 `requestUrlQueryRedacted=true`、URL 含 `token=[REDACTED]`、不含明文（真实 PostgreSQL） |
| O6-3 | 整体截断不会「截回」凭据，也不丢脱敏标记 | `[x]` | 先脱敏后截断（`audit-input.ts:158-166`）；探针 D.1：路径本身 >512 时 query 整体被截掉、明文不出现、`queryRedacted` 仍为 `true` |
| O6-4 | `resource` 永不含 query | `[x]` | `endpointAudienceAuditResource` 只拼 `METHOD + 模板/常量`（`audit-input.ts:216-223`）；用例断言 `resource='POST unrouted'` |
| O6-5 | 解码失败的敏感键 | `[!]` | 见 **R-5**（信息级）：`?token%zz=secret` 的解码失败回退原文 → 规范化后不再命中 → 明文落库，与代码注释「宁可多脱敏，不可把凭据写进审计」（`audit-input.ts:45-48`）自述冲突；`?q=<凭据>` 不脱敏是**已声明的键名策略**（探针 P4.2），非缺陷 |
| O6-6 | 畸形输入不崩溃 | `[x]` | 探针 P4.1：`decodeURIComponent` 失败回退原文，不抛错；空 segment / 无 query / fragment 行为与契约 §11.7.4 一致 |

### 2.6 O-7：414 结论与证据

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| O7-1 | 生产装配确实是**默认**`maxParamLength`/无 `frameworkErrors` | `[x]` | `governance/src/index.ts:111` 是仓库唯一 `Fastify({...})` 构造点，仅传 `logger/https/genReqId`；`grep maxParamLength\|frameworkErrors` 在 `*.ts` 中零命中 |
| O7-2 | 414 在路由器层发生，应用层钩子/错误处理器全部不执行 | `[x]` | `g1b-o7-max-param-length` 用例 1（2/2 通过）：`onRequest`/`preValidation`/`onError`/`onSend`/`onResponse`/`setErrorHandler`/`setNotFoundHandler` 事件数组为空，状态 414、`FST_ERR_MAX_PARAM_LENGTH` |
| O7-3 | 探针路由是**真实**注册路由（不是虚构路径） | `[x]` | `/api/v1/nodes/:id/heartbeat` 同时存在于 `fleet-v1.ts:25` 与 `audience-registry.ts:104`，并在生产装配中注册 |
| O7-4 | `frameworkErrors` 取舍理由成立 | `[x]` | 用例 2 实测同一入口接管 `FST_ERR_MAX_PARAM_LENGTH` 与 `FST_ERR_BAD_URL`（会改变全部框架错误响应路径）；「生产装配=测试装配」约定见 `index.ts:111` 的 `providedApp` 参数 |
| O7-5 | 414 仍按 414 拒绝（不构成绕过） | `[x]` | 用例 1 断言 414；超长参数属拒绝方向，且不进入任何鉴权/授权判定 |

## 3. 本机复跑证据（2026-12-01，`governance/`）

命令模板（逐文件单独运行，避免串扰；`--test-reporter=tap` 以便机器核对计数）：

```pwsh
$node = "C:\Program Files\nodejs\node.exe"
& $node --import tsx --test --test-reporter=tap test/<suite>.test.mjs
```

| # | 套件 | 实际结果 | 耗时 | 期望 | 一致 |
|---|---|---|---|---|---|
| 1 | `g1b-audit-denial-correlation.test.mjs` | **10/10 pass**，0 fail，exit 0 | 0.4s | 10/10 | ✅ |
| 2 | `g1b-audit-input-bounds.test.mjs` | **8/8 pass**，exit 0 | 0.4s | 8/8 | ✅ |
| 3 | `g1b-o7-max-param-length.test.mjs` | **2/2 pass**，exit 0 | 0.4s | 2/2 | ✅ |
| 4 | `g1b-endpoint-audience-registry.test.mjs` | **11/11 pass**，exit 0 | 0.7s | 11/11 | ✅ |
| 5 | `p1-runtime-resolve.test.mjs` | **35/35 pass**，exit 0 | 23.6s | 35/35 | ✅ |
| 6 | `p1-7b-bearer-rit.test.mjs` | **17/17 pass**，exit 0 | 24.6s | 17/17 | ✅ |
| 7 | `p17-rit-pep.test.mjs` | **15/15 pass**，exit 0 | 24.6s | 15/15 | ✅ |
| 8 | `p1-16-qms-mcp-http.test.mjs` | **19/19 pass**，exit 0 | 0.9s | 19/19 | ✅ |
| 9 | `g1b-hasroute-failclosed.test.mjs`（提交信息内的附加项） | **4/4 pass**，exit 0 | 0.4s | 4/4 | ✅ |
| 10 | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0（0 error）** | — | 0 | ✅ |

- 与提交信息声明的数字**逐项一致**（10/10、8/8、2/2、11/11、4/4、35/35、17/17、15/15、19/19、tsc 0）。
- 两轮独立运行（第一轮为退出码判别，第二轮为 TAP 计数判别）结论一致，排除「runner 未退出/被截断」造成的假绿。
- 未出现上一轮 O-8 记录的 `p1-runtime-resolve` runner 不退出（本次 23.6s 正常退出）。

## 4. 代码审查要点（生产路径逐行）

### 4.1 唯一审计汇聚点与调用面

```
全局门 onRequest（global-runtime-auth.ts:75-130）
  └─ resolveEndpointAudience()                         audience-registry.ts
  └─ 失败且 code=AUDIENCE_MISMATCH
       └─ recordRuntimeAudienceDenialAudit()           pep.ts:305
            ├─ runtimeAuditTokenFacts()（只认验签成功） pep.ts:313
            ├─ deriveRuntimeSessionCorrelationForAudit() authority.ts:498（L3，只读）
            ├─ admitRuntimeAudienceDenialAudit()      audit-throttle.ts:88（O-5，仅无界路径）
            ├─ boundAuditUrlDetails()（O-6，先脱敏后截断）audit-input.ts:144
            └─ recordRuntimeAuditEvent()（插入）        audit.ts:154
路由 PEP（pep.ts:448-474 enforce / 547-571 shadow）
  └─ 同一入口，差异仅 details.shadowFolded
```

- 全仓库该入口 3 个调用点（`global-runtime-auth.ts:116`、`pep.ts:451`、`pep.ts:548`），不存在绕过路径；全局门只传 `resolution`，`resource`/诊断字段由入口自建（O-1 内聚）。
- `recordRuntimeAudienceDenialAudit` **不抛错**：写库异常被 `try/catch` 转为 `false`（`pep.ts:422-424`），L3 派生函数自身也永不抛（`authority.ts:513-514, 532-534`）→ shadow 不会被审计拖崩，enforce 由 `deny()` 显式转 503。

### 4.2 L3 的关键正确性点（逐条核对）

1. **验签是唯一入口**：`runtimeAuditTokenFacts` 先 `verifyRuntimeIdentityToken`，失败即 `null`；payload 只做只读派生（`pep.ts:185-215`）。
2. **复核不看端点受众**：`validateRuntimeIdentityClaims(payload, { nowSeconds, clockSkewSeconds })` 不传 `audience`（`authority.ts:509-512`）——这是**故意**的：受众不匹配正是拒绝原因，不能因此丢掉其余可核验绑定。
3. **绑定检查与认证路径同源**：直接复用 `bindRuntimeSession`（`authority.ts:519-530`），不复制规则 → 不会出现「拒绝审计的绑定口径比认证宽」的漂移。
4. **声明值只进比对、不进字段**：`claimedDelegatedBy` 仅用于一致性比对（`authority.ts:415-420`），actor 的 `delegatedBy` 来自 `manifest.principal.userId`（`authority.ts:409`）。
5. **失败原因只写服务端原因码**：`runtimeSessionCorrelationReasonOf` 优先 `details.reasonCode`、其次 `RUNTIME_*` 错误码，兜底 `RUNTIME_SESSION_CORRELATION_UNAVAILABLE`（`authority.ts:469-480`）；不含调用方文本。
6. **截断先于比对**：`boundAuditText(declared.sessionId/taskId/grantId/delegatedBy)` 再用于派生（`pep.ts:322, 331-334`），截断只会导致**放弃关联**（fail-closed 方向），不会放宽。

### 4.3 O-5 的关键正确性点

- 准入在 `resolution` 存在且无界时执行；**键**= `tenantId\u0000runtimeIdentity\u0000resource`（`pep.ts:357-360`）。其中 `tenantId`/`runtimeIdentity` 来自验签或占位 actor，`resource` 由服务端构造（`METHOD + 模板/常量`）。
- 时钟回拨按新窗口处理（`audit-throttle.ts:106-114`），避免状态卡死导致永久抑制；`positiveInteger` 保证注入参数非法时回退常量。
- 被抑制时返回 `true` 且**不写库**（`pep.ts:361`），enforce 的 `deny()` 因此不会把「按策略抑制」误判成「存储不可用」→ 不会因限速产生新的 503。
- 有界性：`MAX_TRACKED_KEYS=1024` + 淘汰最早窗口键；键为进程内 Map，无外部依赖、无定时器（不会引入后台故障源）。

### 4.4 O-6 / O-1 的关键正确性点

- **顺序不可交换**：`boundAuditUrlDetails` 先按 `&`/`=` 拆分 query，对敏感键替换值、对长值逐项截断，再由 `truncateBounded` 做 512 整体截断（`audit-input.ts:110-167`）。因此整体截断只会截断**已脱敏**文本。
- **`resource` 与 `requestUrl` 解耦**：`resource` 不含 query、不含原始路径（未路由为常量 `unrouted`），`requestUrl` 是唯一路径证据（≤512）。
- **`requestId` 的两个摘要域不同**：`event_id` 使用内容寻址（`audit.ts:134-148`，含 actor/action/resource/outcome 的域分隔摘要），`requestIdTag` 使用 `eaagp/audit/request-id/v1` 前缀（`audit-input.ts:188-196`）——两者都不落明文，且 `requestIdTag` 可离线反查，满足排障需求。

## 5. 仓库外独立探针（未修改仓库任何文件）

- 位置：`%TEMP%\sec-g1ol-probe\probe.mjs`、`probe2.mjs`；运行方式：`& $node --import tsx <probe>`（工作目录 `governance/`），只通过 `file:///E:/work/deepseek%20harness/governance/...` 只读引用源码与 `node_modules`。
- 结论：probe 1 共 33 项检查，**31 PASS + 2 项缺口确认**（P3.3 → R-3、P4 畸形键 → R-5）；probe 2 共 5 项，**5/5 PASS**。

| 探针 | 目的 | 结果 |
|---|---|---|
| P1.1–P1.4 | O-5 键含客户端可选 `METHOD` 的实际影响 | 32 种方法全部被判「无界」；`resource` 互不相同 → 32 个独立限速键；真实 HTTP 32/32 被 Node 接受（非 400）；同秒可写 **640 行**（20×32） |
| P2.1–P2.2 | `denialAggregation.windowStart` 语义 | 聚合行 `windowStart` = **新窗口**起点（`t0+65`），不是被抑制窗口起点（`t0`）→ R-4 |
| P3.1–P3.4 | O-1 覆盖优先级 | 服务端事实全部不可覆盖（PASS）；`req.url` 缺失时调用方 `requestUrl*` 残留（R-3）；无聚合时调用方 `denialAggregation` 残留（R-3） |
| P4.1–P4.4 | O-6 编码/畸形输入 | 7 类敏感键命中；畸形转义键绕过（R-5）；无过度匹配（`q`/`monkey` 不命中） |
| P5.1–P5.3 | L3 的 DB 放大与失败不落库 | 30 次请求 → **30 次会话查询 + 20 行 INSERT**（R-2）；失败路径 20 行全部 `sessionId=null` + `RUNTIME_SESSION_NOT_FOUND` |
| A.1 | 非常规方法是否仍走 `onRequest`（决定 P1 是否可被真实利用） | `GET/PROPFIND/PURGE/M-SEARCH/REPORT/LOCK/PUT/DELETE` 8/8 均执行 `onRequest` 并 404 → 审计入口可达 |
| B.1 | 解码失败键的脱敏绕过复现 | `/x?token%zz=S3cr3t-Value` 明文保留；同串中的 `to%6Ben`、`token` 正常脱敏 |
| C.1–C.2 | 契约反查命令与实现一致性 | 命令输出 == `auditRequestIdTag()`；tag 不含明文、定长 36 |
| D.1 | 长路径 + 敏感 query 的截断顺序 | 明文不出现、`queryRedacted=true`、长度=512 |

## 6. 观察项与残余（均不阻塞，建议排期）

| ID | 级别 | 内容 | 影响 | 建议 |
|---|---|---|---|---|
| **R-1** | 中低 | O-5 的限速键包含 `METHOD`（`pep.ts:357-360` 经 `resource`），而方法由客户端选择、Node 接受 ≥32 种 | 未路由拒绝行数上限实际为 `20 × 方法数 / 60s / 主体 / 租户`（探针实测 640/窗口），不是 20；仍比整改前**无界**好 32×，且未认证主体无法进入该路径（`AUDIENCE_MISMATCH` 需要验签成功的 token） | 把限速键收缩为 `tenantId + runtimeIdentity + 'unrouted'`（方法只留在 `resource` 里），或在契约 §11.7.3 明写「每 `(主体, 方法)` 20 行」；两者都是小改 |
| **R-2** | 中低 | L3 会话关联在 O-5 准入**之前**执行（`pep.ts:325-339` vs `:356-370`），每请求 1 次 `getSessionWithManifest`（3 SQL，另加 task 查询） | 未路由刷量会把 DB 读放大 3–4 倍，且**不被限速抑制**（探针 P5.1：30 请求 30 次查询 vs 20 行） | 先取准入、被抑制则跳过关联；或对 `(identity, sessionId)` 做短 TTL 负缓存；聚合行只需 `suppressedCount`，无需逐条关联 |
| **R-3** | 低 | 条件省略字段可被调用方 `details` 覆盖：`requestUrl`/`requestUrlTruncated`（`req.url` 缺失时）、`denialAggregation`（无聚合时）；`tokenAudience` 在未验签时回退调用方值（`pep.ts:402`） | 现有两个调用点都不传这些键 → 目前不可利用；但契约 §11.7.2「调用方不能覆盖这些字段」表述过宽，未来新调用点可能踩坑 | 无条件写出服务端键（缺失写 `null`），或对 `details` 做键白名单；契约改为「已构造的服务端事实不可覆盖」 |
| **R-4** | 低（可诊断性） | `denialAggregation.windowStart` 取的是**新窗口**起点（`audit-throttle.ts:110-113` 先覆盖再返回），而不是发生抑制的窗口 | 排障时聚合行时间戳与 `suppressedCount` 所属窗口错位最多 60s；测试未断言该字段 | 返回覆盖前的 `windowStartSeconds`，或改名为 `aggregationRowWindowStart` 并新增 `suppressedWindowStart`；补一条断言 |
| **R-5** | 信息 | query 键 `decodeURIComponent` 失败时回退原文（`audit-input.ts:86-96`），`?token%zz=secret` 因此不脱敏；与注释「宁可多脱敏」冲突 | 需客户端自己把凭据放在畸形键名下；实际泄露面很小，但属策略不一致 | 解码失败时也对原文（去分隔符/小写）做敏感判定，失败即脱敏 |
| **R-6** | 低（覆盖缺口） | 新增的「enforce 受众拒绝 + 审计写失败 → 503」分支（`pep.ts:470-474`）无自动化用例；现有 RI-12 用例（`p17-rit-pep.test.mjs:341-362`）用的是**受众匹配**的 gateway token，其 503 来自 handler 的 `gateway.ts:743-760`。另：`RuntimeAudienceDenialAuditInput.expectedTenantId` 被两个调用点传入但入口从未使用（`pep.ts:271` 声明、正文无引用） | 代码语义经审阅正确（与旧路径等价：写失败 → 503），但回归保护缺失；死参数会让人误以为有租户交叉校验 | 补 1 条用例（failingPool + 受众不匹配 token → 503）；删除或实现 `expectedTenantId` |
| **R-7** | 低（审计归属） | L3 关联不校验「会话属于该 token 的 node/主体」：`bindRuntimeSession` 只校验租户/资源/纪元/Grant/状态/租约，`delegatedBy` 仅在请求自报时比对；`market_session` 无 node 绑定字段（继承既有 I2「声明与路由绑定强度」） | 同租户同资源下，A 的拒绝行可能被归属到 B 的 ACTIVE 会话（仅审计归属，不授权、不放行） | 在契约 §11.7.1 明写该上限（「关联字段证明会话与 token 同租户同资源，不证明同一 node」）；或要求 `delegatedBy` 必填后再比对 |
| **R-8** | 信息（治理口径） | ADR-0021 把 L3 标为「**已关闭**」、`post-p1-open-items.md` 把 O-1/O-5/O-6 标为 `FIXED`，均发生在 SEC 复评之前；`sec-g1-b-remediation-review.md` 的开发者增补则写「以 SEC 复评为准」 | 状态标签早于签核，容易被读成「已验收」 | 以本报告为关闭依据；状态建议写 `FIXED (SEC-reviewed 2026-12-01, 附残余 R-x)`；O-2 仍为「未做」 |
| **R-9** | 信息 | 测试专用 API（`resetRuntimeAudienceDenialAuditThrottle` / `runtimeAudienceDenialAuditThrottleSize`）经 `runtime-identity/index.ts` 进入生产 barrel | 生产 handler 可清空限速状态（当前无调用点） | 用 `@internal` 注释隔离或从生产 barrel 移出 |
| **R-10** | 信息 | 多副本各自限速（已记录于契约 §11.7.3）；`1024` 键上限的淘汰策略可被「大量主体」重置他人窗口（需大量合法 token） | 与 R-1 叠加时总上限 = 副本数 × 方法数 × 20 / 窗口 | 与 R-1 一并在卡里评估；契约已如实登记，无需新增 |

> 注：上一轮 O-2（`requestUrlOriginalLength`）仍**未做**，本卡未声称覆盖；O-3/O-4 已于 2026-12-01 关闭；O-8 本次未复现（§3）。

## 7. 与四眼窗口 / 下一阶段的关系

1. **四眼真实窗口（2026-12-02 09:50 CST 之后，方案 A）不依赖 G1-OL**：
   - G1-OL 的改动全部落在「受众拒绝审计」的输入与关联上；**未改**鉴权判定、`RUNTIME_IDENTITY_MODE` 默认值（仍 `shadow`）、PDP、市场链（Listing/Grant/审批）路径与任何 gate/开关；
   - 四眼窗口的验收对象是 SEC 双票审批 + Listing/Grant 写链（human JWT 路径），不经过受众审计入口；
   - 因此窗口可按 [`four-eye-window-plan-a-2026-12-02.md`](./four-eye-window-plan-a-2026-12-02.md) 原顺序执行，**不需要**等待 G1-OL 的残余项（R-1/R-2 等）。
2. **但窗口可能实际带上本提交**：窗口的重建步骤若使用当前仓库源（或已同步该提交的部署目录），运行版本会包含 `2c73c65` 的审计改动。建议窗口记录中显式标注「运行版本包含 G1-OL（审计侧，无鉴权语义变化）」，避免事后把审计差异误判为窗口行为变化。
3. **生产准入仍 NOT ADMITTED（不变，且与 G1-OL 无关）**：阻塞项仍是 C1（目标环境 `RUNTIME_IDENTITY_MODE=enforce`，属 D2/部署授权）与 C4（AC7/AC8 部署窗口 + 四眼部署授权）。G1-OL 关闭**不构成**任何生产准入依据。
4. **允许进入下一阶段**：可以。后续建议顺序为：① 先做 R-1/R-2（小改、收益明确：把「行数上限」写成真实上限、去掉未限速的 DB 放大）；② R-3/R-4/R-5/R-6 随下一次触碰 `pep.ts`/`audit-throttle.ts` 的卡一并处理；③ R-8/R-9 属文档与 API 表面收口；④ C1/C4 仍须独立授权窗口。
5. **是否允许据此关闭观察项**：允许——L3、O-1、O-5、O-6 关闭；O-7 以「应用层 NOT POSSIBLE」关闭（不是「已实现」）；O-5 的关闭以接受 R-1 的「20 × 方法数」上限为前提。

## 8. 范围与真实性边界

**在范围内**：`2c73c65` 的全部差异（17 文件）；为核对语义而读取的 `authority.ts`、`pep.ts`、`audit-input.ts`、`audit-throttle.ts`、`audit.ts`、`claims.ts`、`global-runtime-auth.ts`、`index.ts`、`audience-registry.ts`、`delivery/session-store.ts`、`deploy/p1-http-runtime-resolve-acceptance.mjs`、契约 §11.6/§11.7、ADR-0021、`g1-b-endpoint-audience-registry.md` §12、`post-p1-open-items.md` §2.3、上一轮 SEC 报告 §9/§11。

**明确不在范围内**：`.env.prod`/compose/容器 env/生产 gate；任何部署、回滚、enforce 切换；真机 mTLS/真机纯 Bearer；ERP/QMS 真实后端；四眼窗口本身（真实 SSO/双票）与 Listing/Grant 写链。

**真实性边界**：

- RIT 均为进程内 **Ed25519 测试密钥**签发；PostgreSQL 为测试内 embedded-postgres；**未连接生产**。
- 代码审查的「真实 PostgreSQL」证据引自已复跑的 `p1-runtime-resolve` / `p1-7b` / `p17-rit-pep`；`g1b-audit-denial-correlation` 为**桩 DB + 测试密钥**（负例与边界），两者不可互相替代，本报告按此区分措辞。
- 探针运行于 `%TEMP%` 且只读仓库文件；未写入仓库任何运行时/状态文件。
- 复评基线：`2c73c65` 之上有 2 个 docs-only 提交（`cd12536`、`ac4e485`）；已核对 `git diff --stat 2c73c65 ac4e485 -- governance/` 为空 → 复跑的 `governance/` 内容即被审内容。
- 提交与历史提交均**无 GPG 签名**（`git log --format='%G?'` = `N`）；本复评不依赖签名，改以工作树内容 + 本机复跑结果为准。
- **push 未执行（NOT RUN）**：`git ls-remote` 到 `origin` 失败（`Recv failure: Connection was reset`，本机网络不可达 GitHub）。本次提交为本地 fast-forward 提交，待网络恢复后由 Human/授权方推送。
- 未重跑全量 `npm test`；仅按授权范围复跑 8 个指定套件 + 1 个附加套件 + `tsc`。

## 9. 签署

- **代码/测试复评：PASS** —— L3、O-1、O-5、O-6 关闭，O-7 以「应用层 NOT POSSIBLE」关闭；无 High/Critical，无回归，无授权面/状态码变化；复跑计数与提交信息逐项一致。
- **残余**：R-1…R-10（R-1/R-2/R-10 建议另立小卡一并评估；R-3…R-7 随下次触碰处理；R-8/R-9 为口径/API 表面收口）。
- **生产准入：NOT ADMITTED（不变）**：C1 / C4 未完成，本次未部署、未切 `enforce`、未改配置。
- **四眼窗口：不依赖 G1-OL，可按计划执行**（建议记录运行版本包含 `2c73c65`）。
- 复评人：SEC Agent；日期：2026-12-01（Asia/Shanghai）；报告路径：`docs/ops/sec-g1-ol-review.md`
