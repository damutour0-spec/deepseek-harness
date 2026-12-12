# AC7/AC8 A/C 侧独立 QA / 见证计划（2026-12-12）

- 记录 ID：`AC7-AC8-WITNESS-PLAN-2026-12-12`
- 状态：**PLAN ONLY**。生产结论栏全部是 **NOT RUN**。本文件不是执行记录、不是签署、不是准入。
- 基线：`feat/eaagp001-ontology-skill` @ `e01d5e06ed4ce8126b271391207ed9c355fbabce`（`e01d5e0`，含 B 线 2026-12-12 同步）
- 归属：B 线主责执行。A/C 线只做独立 QA / 见证与发布门禁。
- 准入：保持 **NOT ADMITTED**。M1 门 PASS 不覆盖本计划里的生产项。

本计划只规定见证时验什么、证据长什么样、A/C 如何自己复算、结论如何落笔。它不授权开窗，不代替 Human / operator 的书面授权。

## 1. 开窗前已经成立的事实

下表是开窗前的档案事实。窗口当天以当场只读输出为准；档案与当场输出不一致时，见证记录写当场输出。

| 项 | 档案事实 | 见证时怎么用 |
|---|---|---|
| B 线同步 | [`docs/ops/handoff-to-ac-manager-20261212.md`](../../../docs/ops/handoff-to-ac-manager-20261212.md)：AC7/AC8 由 B 线执行；A/C 独立 QA / 见证与发布门禁；AC8 需 B 线 Ops + A/C QA 双人在场 | 归属与时间约束的来源。B 线状态词不抄进 A/C 结论栏 |
| AC7-08/09 | B 线记 **CONDITIONAL**：C1 运行时负向生产 **NOT RUN**；AC7-09 的 B-1 路由记为 N/A | A/C 的生产格从 **NOT RUN** 起算。N/A 只有 §6.2 的分类做完才允许，且只覆盖那一条路由 |
| AC8 | 计划 PREPARED；生产演练 **NOT RUN** | 八个 C1-AC8 生产格保持 **NOT RUN**，直到本计划的窗口留下原始输出 |
| 轮换观测 | 2026-12-12 16:20 起，4 小时 × 6，至 **2026-12-13 16:20** | 该时刻之前不做 AC7 生产负向，也不做 AC8 演练 |
| 轮换结果（B 线同步） | COMPLETED / CONDITIONAL；新指纹 `E0:57:…:54:CA`、serial `…7066`、epoch=2、旧证书 401 | 负向探针只用轮换后仍登记的证书。旧证书 401 `node_certificate_not_enrolled` 是轮换证据，不能填进 AC7-09 |
| B-1 | 已生效：节点包 `p1-25-b1`，`SESSION_PENDING_ROUTE=nodes`，policy `#18`；24h 技术观测 B 线记 PASS（严格 5,762 PERMIT / DENY 0 / legacy 0） | 本计划不重开 B-1 24h，也不把它写成 AC7/AC8。负向窗口不得改这条 policy 或这条路由的运行配置 |
| C1 模式 | `RUNTIME_IDENTITY_MODE=enforce`（2026-12-08 起）；`AUTHZ_PEP_MODE` 未设；`MARKET_*` 未设 | AC7 全程保持这三项。AC8 只有在另行授权的演练档里临时改变 `RUNTIME_IDENTITY_MODE`，并在同一窗口按演练闭环收回 |
| LAB 负向 | [`docs/ops/c1-ac7-negative-matrix.md`](../../../docs/ops/c1-ac7-negative-matrix.md)：F1–F3 修复后 14/14 PASS，0 `KNOWN_GAP`（`c96a532`）。mTLS 在 LAB 里由受信代理头注入；真实证书握手是 shadow 下的 `mtls-live-check`，没有在 enforce 进程里复跑 | LAB 列可以引用。生产列禁止填写 LAB 结果 |
| LAB AC8 | [`docs/ops/c1-rollback-drill.md`](../../../docs/ops/c1-rollback-drill.md) 与 [`.tasks/completed/C1-AC8-DRILL/`](../../completed/C1-AC8-DRILL/task-order.md)：非生产机械回滚已做。生产文件级 `cmp`、AC8-06 全矩阵、恢复后 5 分钟错误率仍是 **NOT RUN** | LAB 耗时（4.49 s）不填进生产 AC8-08 |
| M1 | [`.tasks/in-progress/GAPA-R1-05/m1-joint-gate.md`](../GAPA-R1-05/m1-joint-gate.md)、[`qa-signoff-20261212.md`](../GAPA-R1-05/qa-signoff-20261212.md)：M1 Security Foundation 为 PASS（含已披露残余）。AC7-08、AC7-09、AC8 生产部分 **NOT RUN**，不记为通过。准入 **NOT ADMITTED** | 本计划不改 M1 结论 |
| 签署空栏 | [`.tasks/completed/E-6-PACKAGE/open-items-for-signoff.md`](../../completed/E-6-PACKAGE/open-items-for-signoff.md) §3、§4：生产 AC7-08/09 与 AC8-01…08 留空；未做就写 **NOT RUN** | 窗口记录沿用这个空栏口径 |

[`docs/ops/post-p1-open-items.md`](../../../docs/ops/post-p1-open-items.md) §2.2 仍写「未部署、模式为 shadow」。那一节早于 2026-12-08 的 enforce 写入，不作为本窗口基线。

## 2. 角色与时间窗

| 角色 | 谁 | 在本窗口做什么 |
|---|---|---|
| 执行 | B 线 Ops | 在已授权窗口内发受控请求、留原始输出、按选定回滚档操作。命令由执行人输入 |
| 见证 / 独立 QA | A/C 具名 QA（姓名与工号在开窗单上填写，本计划不代填） | 在场阅读原始输出并自己复算。不输入生产命令，不改生产文件 |
| AC8 双人 | B 线 Ops 与 A/C QA 同时在场 | 从演练前留证到恢复后 5 分钟计数结束，两人都在。任一人离开，未完成的格保持 **NOT RUN**，已开始的档停止 |
| 回滚批准 | Human / 值班 Ops（见 [`c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §4.2 AC8-01） | 书面选定是否演练、选定哪一档、是否在同一窗口回到演练前基线。A/C 不批这一项 |
| 发布门禁 | A/C | 只根据自己的复算写 PASS / CONDITIONAL / NOT RUN。不代 B 线收口，不把见证写成准入 |

时间：

1. 最早开始时刻是 **2026-12-13 16:20 CST**。轮换观测（12-12 16:20 起，4 小时 × 6）结束之前，AC7 生产负向与 AC8 演练都不开始。
2. A/C 自己看时钟，并核对观测关闭记录里的最后一段原始计数。只看到「已经结束」这句话时，窗口保持 **NOT RUN**。
3. AC7 与 AC8 分成两个窗口，中间不交叉。AC7 在 `RUNTIME_IDENTITY_MODE` 仍为 `enforce` 时做。AC8 在 AC7 的探针 `requestId` 已经列清之后另开。先做 AC8 并停在回滚态，AC7 的生产负向就无法按 enforce 口径取证。
4. 旧证书 / 旧私钥的双人清理是 D-10（24h 与 QA/SEC 之后），不是 AC7 或 AC8 的步骤。清理不放进这两个窗口。
5. 开窗单要写明窗口 ID、日期、选定的 AC8 档（若做演练）、双人姓名。没有这张单，下面所有生产格保持 **NOT RUN**。

## 3. 禁止项

- A/C 不执行：不发生产请求，不登录生产主机做变更，不跑迁移，不重建容器，不切节点配置。
- A/C 不改生产：不改 `.env.prod`、compose、policy、节点包、证书、`SESSION_PENDING_ROUTE`。
- 不切 `AUTHZ_PEP_MODE`，不改 `MARKET_*`。这两项在 AC7 与 AC8 里都保持开窗前的未设状态。回滚手段里也不使用它们。
- 不与轮换观测窗口叠加任何生产变更。16:20 之前的只读复算若要做，也只能在观测方已经在跑的证据之外另取，且本计划不把观测窗口内的新请求当成 AC7 探针。
- 不把 LAB 14/14、LAB 回滚 4.49 s、B-1 24h 的 5,762、或 B 线的 CONDITIONAL 抄进生产结论。
- 不代签。Agent、转述、预填的 PASS 都不是签署。
- 证据与聊天里不出现私钥、token、`resident.env` 全文、完整 `Authorization` 头。证书只记指纹与 serial。

## 4. 独立复核怎么做

A/C 先看原始输出，再看 B 线写的结论。结论只能从原始输出里算出来。

每条生产用例都要凑齐四样，缺一样就不能写 PASS：

| 维度 | 要看到的原始材料 | A/C 复算 |
|---|---|---|
| 生产负向 | 该次请求的 HTTP 状态与错误码原文（响应文件，不是摘要表） | 自己读状态码与 `code`。与 §5、§6 的期望逐字对照 |
| 策略 | `policy` 目标行的查询输出（主体、资源、动作、效果、行 id） | 自己数行。开窗前与开窗后两份输出逐字段相同。`AUTHZ_PEP_MODE`、`MARKET_*`、`RUNTIME_IDENTITY_MODE` 的 `printenv` 原文另附 |
| 路由 / Decision | `authorization_decisions` 在探针时间窗内的行：`routeId`、`decision`、`reason`、`subject`、`requestId`、`decided_at` | 自己按 `routeId` 计数。探针 `requestId` 清单由 A/C 从响应文件摘出，不直接采用 B 线给的排除清单 |
| 审计 | `runtime_audit_event` 行：`action`、`outcome`、`reason_code`、`requestIdTag`、`details.shadowFolded`、actor | 自己把响应里的请求标识与审计行配对。配不上的用例保持 **NOT RUN** 或 **CONDITIONAL**，不写成已配对 |

全局门在进入 runtime 审计之前就拒绝的用例（无凭据、纯 Bearer 租户不符）没有 `runtime_audit_event`。这种用例在审计格写「无 runtime 审计行」，并附上证明查询时间窗内没有对应新行的计数输出。缺这句就还是 **NOT RUN**。

证据形式只认这四类：日志原文、Decision 计数的查询输出、审计行与请求的配对、命令输出（`printenv` / `sha256sum` / `cmp` / `docker inspect` / `healthz`）。复述型 markdown 只可当索引。索引与原始输出不一致时，以原始输出为准，该条不升 PASS。

## 5. AC7-08 见证清单

AC7-08 验的是 enforce 下的生产负向路径。期望来自 [`c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §4.1 与 §5，以及 LAB 矩阵里已经修过的 F1–F3 口径。2026-12-08 生产侧只做过「无凭据 → 401」这一类；其余生产负向仍是 **NOT RUN**。那一次 401 不填进本窗口的结论，除非 A/C 在本窗口重新看到原始响应并完成四样对照。

探针使用轮换后仍登记的 `node.win.1` 证书与当次受控 RIT。指纹入证据，私钥不入。human JWT 的 legacy 拒绝在 gateway / 工具门取，不在心跳上取：心跳会先返回 `NODE_IDENTITY_REQUIRED`，那不是 `RUNTIME_LEGACY_JWT_FORBIDDEN`。

| ID | 要验什么 | 证据形式 | A/C 独立复核 | 本计划结论 |
|---|---|---|---|---|
| W08-00 | 开窗基线：`printenv RUNTIME_IDENTITY_MODE` 为 `enforce`；`AUTHZ_PEP_MODE` 无输出；`MARKET_*` 无输出；policy `#18` 仍是唯一的 `node.win.1` / `market-session:*` / `mkt.session.read` allow；`mkt.session.node.list` 的既有轮询仍是该节点 PERMIT | 命令输出 + policy 查询输出 + 开窗前 5 分钟 Decision 计数 | 自己读三份原文并数行。基线对不上就停，下面各行保持 **NOT RUN** | **NOT RUN** |
| W08-01 | 无凭据打受保护路由 → 401 `unauthorized`。全局门拒绝，无 runtime 审计行 | 响应原文 + 时间窗内 `runtime_audit_event` 计数为 0（该请求） | 自己读 HTTP/code，并核对计数输出里没有新审计行 | **NOT RUN** |
| W08-02 | 有效 human JWT → gateway 工具门 401 `RUNTIME_LEGACY_JWT_FORBIDDEN`。审计 `shadowFolded=false`，actor 为 legacy human，无 token 明文 | 响应原文 + 审计行 | 自己对 `requestId` / `requestIdTag`，自己读 `reason_code` 与 `shadowFolded` | **NOT RUN** |
| W08-03 | 纯 Bearer 错受众，两个方向：resolve 受众打 gateway，gateway 受众打 resolve → 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`。审计 `audienceGate=endpoint-registry`，`shadowFolded=false` | 两份响应 + 两行审计 | 两个方向都配对才算这一行。少一个方向保持 **NOT RUN** | **NOT RUN** |
| W08-04 | mTLS + resolve 受众 RIT 打 gateway → 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`。这是路由 PEP，`audienceGate=route-pep`，`shadowFolded=false` | 响应原文 + 审计行 | 自己确认 `audienceGate` 不是 endpoint-registry。值缺失则这一行 **CONDITIONAL** 的上限是「拒绝已看到、门控字段未证明」，不能写 PASS | **NOT RUN** |
| W08-05 | scope 不足：mTLS 持有 `mkt.session.read` 打 gateway，以及纯 Bearer 的有效工具受众但无工具 scope → 403 `RUNTIME_IDENTITY_SCOPE_DENIED`。两路审计 `shadowFolded=false` | 两份响应 + 两行审计 | 两路都配对。纯 Bearer 这一路是 shadow 会折叠的差异点，不能只用 mTLS 一路代替 | **NOT RUN** |
| W08-06 | mTLS + 过期 RIT → 401 `RUNTIME_IDENTITY_EXPIRED`；mTLS + 已撤销 jti → 401 `RUNTIME_IDENTITY_REVOKED`。审计原因与响应一致，`shadowFolded=false` | 两份响应 + 两行审计 | 过期与撤销分开计。轮换造成的 epoch=2 旧 RIT（`RUNTIME_IDENTITY_EPOCH_STALE`）另记在轮换证据里，不顶替这两格 | **NOT RUN** |
| W08-07 | mTLS + resolve 受众 RIT + 不存在的 session → resolve 409 `RT_SESSION_NOT_ACTIVE`。审计 `reason_code` 可以仍是 `RUNTIME_IDENTITY_INVALID`，但 `details.reasonCode=RUNTIME_SESSION_NOT_FOUND` 且带 sessionId，`shadowFolded=false` | 响应原文 + 审计行的 `details` | 自己读 `details.reasonCode`。只有 HTTP 409、没有这条 detail，写 **CONDITIONAL** | **NOT RUN** |
| W08-08 | 错租户两条：纯 Bearer 的 `tenantId` 与已登记节点不符 → 403 `RUNTIME_IDENTITY_TENANT_MISMATCH`（全局门，无 runtime 审计）；mTLS 证书节点租户与 RIT `tenantId` 不符 → 403 同码，审计含 `expectedTenantId`（证书节点）与 `tokenTenantId`，`shadowFolded=false`，节点 `last_seen` 不被这次请求推进 | 两份响应 + 第二路审计行 + 心跳时间查询输出 | 两路都看。LAB 的 N14 不填这里。`last_seen` 要以查询输出的时间戳比较，不接受「未更新」这句说明 | **NOT RUN** |
| W08-09 | 负向做完之后，策略与路由没有被改写：policy 行与 W08-00 相同；三个模式变量相同；`mkt.session.node.list` 上，探针清单之外的新 DENY 为 0；该节点轮询 PERMIT 仍在 | policy 查询输出 + `printenv` 原文 + Decision 计数（A/C 自己的探针清单） | 自己做差。出现清单外 DENY，这一行失败，窗口按 B 线既有停止口径上报，A/C 不执行回滚 | **NOT RUN** |
| W08-10 | 审计汇总：上面每一条有审计的拒绝，`shadowFolded=false`，`reason_code` 与响应一致（W08-07 允许约定的分层），`details` 无 token / 密钥明文，行能用 `requestIdTag` 配上响应 | 审计查询输出（行，不是计数摘要） | 自己数「false」的行数，并与响应份数对照。B 线写的「12/12」不采用 | **NOT RUN** |

W08-01 至 W08-08 全部有自己的原始输出且 W08-09、W08-10 复算通过，AC7-08 生产负向才可以记 **PASS**。任一负向被放行（2xx）记失败，不记 CONDITIONAL。只完成一部分时，完成的行单独记，总项记 **CONDITIONAL**，并列出未做的 ID。一行都没有原始输出，总项保持 **NOT RUN**。

## 6. AC7-09 见证清单

AC7-09 验的是：已登记节点证书、没有 RIT，打心跳和工具调用，得到 401 `RUNTIME_IDENTITY_REQUIRED`，审计为 DENY 且 `shadowFolded=false`。LAB 用代理头走过身份路径；生产要看到真实证书握手下的同一拒绝。企业 CA 的只读 `GET /healthz`（C-9）不是 AC7-09。

| ID | 要验什么 | 证据形式 | A/C 独立复核 | 本计划结论 |
|---|---|---|---|---|
| W09-01 | 已登记新证书、无 RIT → 心跳 401 `RUNTIME_IDENTITY_REQUIRED`。审计 action `runtime.node.heartbeat`，`shadowFolded=false`。证书指纹与轮换后 DB 指纹一致 | 响应原文 + 审计行 + 指纹对照（只写指纹） | 自己读错误码。旧证书的 `node_certificate_not_enrolled` 不计入 | **NOT RUN** |
| W09-02 | 同一条件 → gateway 或 QMS 工具门 401 `RUNTIME_IDENTITY_REQUIRED`，审计 DENY，`shadowFolded=false`。生产没有该工具流量时，这一行保持 **NOT RUN**，不改用 LAB | 响应原文 + 审计行 | 自己配对。心跳一行不能代替工具门一行 | **NOT RUN** |
| W09-03 | 真实握手：上述请求走节点本机已登记证书的 TLS 客户端认证，而不是代理头注入。证据含握手结果与指纹，不含私钥 | 命令输出里的握手与 HTTP 行 | 输出里看不到证书被发送、或指纹对不上 DB，这一行 **NOT RUN** | **NOT RUN** |
| W09-04 | 策略 / 路由 / Decision：这两次负向没有改 policy，没有把 `mkt.session.node.list` 的轮询打成 DENY，没有切 PEP / MARKET | 与 W08-09 相同的三份输出，时间窗覆盖 W09 | 自己数。W09 的 `requestId` 加入 A/C 的探针清单 | **NOT RUN** |

W09-01 与 W09-02 都配对且 W09-03、W09-04 成立，AC7-09 生产才可以记 **PASS**。只有心跳、没有工具门，总项 **CONDITIONAL**。没有生产请求，总项 **NOT RUN**。

### 6.1 B-1 路由上的 N/A 怎么独立判定

B 线把「AC7-09 B-1 路由」记为 N/A。A/C 不沿用这句，自己分类：

- B-1 新路由是 `mkt.session.node.list`。部署包 [`b-1-deploy-package.md`](../../../docs/ops/b-1-deploy-package.md) §9 里，这条路由在 `AUTHZ_PEP_MODE` 未设时由节点会话读授权决定，负向期望是 `NODE_IDENTITY_*`、`ACTION_DENIED` / `NO_MATCHING_POLICY`、`SHR_*`，不是 `RUNTIME_IDENTITY_REQUIRED`。
- A/C 若从原始响应和 Decision 行看到：该路由的拒绝码属于上述节点 / PDP 口径，且该次请求没有 `runtime_audit_event` 的 `RUNTIME_IDENTITY_REQUIRED`，则 **只把这一条路由** 记为 N/A，并附上 `routeId`、HTTP、Decision 行。
- N/A 不关闭 AC7-09。心跳与工具门仍按 §6 的表取证。
- 若该路由实际返回 `RUNTIME_IDENTITY_REQUIRED`，则它属于 AC7-09，改按 W09 的格子记录，不再写 N/A。
- 看不到原始响应时，这一格保持 **NOT RUN**，不写 N/A。

## 7. AC8 生产演练见证清单

这里的 R1、R2、R3、R4 是 C1 回滚阶梯，定义在 [`c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §6.1，对应 C1-AC8-01…08。四档是按优先级分开的做法，窗口里只执行 Human 书面选定的一档。做完 R1 之后不继续做 R2、R3、R4。未被选定的档保持 **NOT RUN**。

B-1 部署包 §11 也有一组 R1→R2→R3→R4（节点回 legacy、删除 policy、回切镜像、全库恢复）。那是另一条梯子，生产上仍是 **NOT RUN**，不属于本 AC8 窗口。本窗口不动 `SESSION_PENDING_ROUTE`，不删 policy `#18`，不用全库 dump 回滚。

LAB 演练只证明隔离环境里的机械回滚。生产演练要另留 §7.2 的证据。

### 7.1 双人与演练闭环

- 双人：B 线 Ops 输入命令，A/C QA 在同一时段阅读每一段输出并复算。两人不同时在场，该档不开始。
- 演练前留证（AC8-02）做完之前，不进入选定档。
- 这是演练时，同一窗口还要有「回到演练前基线」：把演练前的 `.env.prod` 逐字节拷回，`printenv RUNTIME_IDENTITY_MODE` 回到 `enforce`，healthz 200，心跳审计恢复 PERMIT。回到基线也由 B 线执行、A/C 见证。
- 窗口结束时仍停在 shadow / `off` / 旧镜像，演练总项不能写 PASS，最高 **CONDITIONAL**，并写明当前模式与镜像。那是未闭环，不是演练通过。
- 若 Human 批的是事故回滚而不是演练，则不要求回到 enforce；AC8 按「回滚后不再残留选定档之外的 enforce」记录，并单独写明这不是演练闭环。两种授权不要混在一张单里。

### 7.2 各档证据

选定档的每一行都要有命令输出或查询输出。A/C 从输出里重读哈希、状态与计数。

| 档 | 这一档在验什么 | 证据 | A/C 复算 | 未选定或未做时 |
|---|---|---|---|---|
| 公共前置 AC8-01 / 02 | 触发条件与批准人已书面写明；回滚前 `.env.prod` 的 sha256 与行数、容器状态、镜像 digest、healthz、迁移条数、审计计数都已留存 | 授权单原文 + 命令输出 | 自己重读 sha 与行数，并与授权单上的档位一致。没有批准人，整档 **NOT RUN** | **NOT RUN** |
| R1 | 用变更前备份逐字节恢复 `.env.prod`（删掉 `RUNTIME_IDENTITY_MODE` 行的那种备份），重建 governance。期望：文件 `cmp` 与备份一致；容器 running 且 RestartCount=0；`printenv` 为空（代码默认 shadow）；镜像 digest 不变；迁移条数不变 | `sha256sum`、`cmp`、`docker inspect`、`printenv`、healthz 三次、迁移计数 | 自己看 `BYTE_IDENTICAL` 与 RestartCount。哈希只写在说明里、没有命令输出，这一档 **NOT RUN** | **NOT RUN** |
| R2 | 把 `RUNTIME_IDENTITY_MODE` 写成 `shadow` 再重建。行为与 R1 的 shadow 相同，但文件 sha 与演练前基线不同，逐字节恢复不成立 | 与 R1 相同的命令输出，另加 sha 对照 | 看到 sha 与基线相同，就不是 R2。这一档的结论里写明「逐字节证据不成立」 | **NOT RUN** |
| R3 | 把模式写成 `off` 再重建。该值在这套 PEP 里的放行 / 折叠与 shadow 相同，审计里的 mode 值不同。它不是「检查已关闭」 | `printenv` 原文 + 一条行为探针的响应与审计 | 输出不是精确的 `off`，不能记成 R3。见证记录禁止把 R3 写成关闭了身份检查。本档不作为推荐演练档 | **NOT RUN** |
| R4 | 镜像回到变更前 digest，受众注册表随之不在。无迁移可退。可能同时离开当前 G1-B 代码 | `docker inspect` 的镜像 ID、注册表文件测试的命令输出、迁移计数 | 自己对照授权单里的目标 digest。源码与镜像不一致时记入证据，不写成已对齐 | **NOT RUN** |

### 7.3 选定档之后的回滚验证

下面每行都针对**已经执行的那一档**。未执行则整节保持 **NOT RUN**。

| ID | 要验什么 | 证据形式 | A/C 复算 |
|---|---|---|---|
| V-R1 | `.env.prod` 与该档的期望一致（R1：与备份逐字节相同；R2/R3：模式行就是书面写的那一个值；R4：镜像 digest 匹配且 env 变更符合授权单） | `cmp` 或 `sha256sum` 或 inspect 原文 | 自己重读，不采用「已恢复」摘要 |
| V-R2 | 容器 running，RestartCount=0，healthz 连续 3 次 200 | inspect + 三次 curl 输出 | 自己数 200 的次数 |
| V-R3 | 模式与该档一致。R1 时期望 `printenv RUNTIME_IDENTITY_MODE` 为空 | `printenv` 原文（只含这个键） | 空输出与「未打印」要能区分：命令本身的退出记录要在 |
| V-R4 | 行为：mTLS 且无 RIT 的心跳回到该档的期望（shadow / `off` 为 200 折叠；R4 按旧镜像的实际行为记录，不套用新代码期望）。带 RIT 的心跳仍 200。错受众仍 401。受众拒绝审计的 `shadowFolded` 与该档一致（shadow 折叠为 `true`） | 响应原文 + 审计行 | 三路都配对。缺 mTLS 无 RIT 这一路，AC8-06 最高 **CONDITIONAL** |
| V-R5 | 无 DB 回退：迁移条数与演练前相同，不删审计、审批、Grant、Session。`tenant_config` 行数不变 | 演练前后的计数查询输出 | 自己做差。出现删除语句则这一行失败 |
| V-R6 | 耗时：从重建命令到 healthz 200 且模式已按该档生效。目标 ≤ 15 分钟。另附恢复后 5 分钟的 5xx 计数与心跳审计 | 时间线（命令输出里的时间戳）+ 日志计数 + 审计计数 | 自己减时间。LAB 的 4.49 s 不填这里。5 分钟计数缺失则 AC8-08 为 **CONDITIONAL** |
| V-R7 | 演练闭环（仅演练授权）：同一窗口回到演练前 `.env.prod` 字节，`printenv` 为 `enforce`，healthz 200，心跳 `PERMIT` 恢复。policy 与 PEP / MARKET 仍未被改 | 第二套 sha / cmp / printenv / healthz / 审计 | 自己对照演练前留证的 sha。对不上则总项 **CONDITIONAL** |

事故回滚不填 V-R7，改为一条「停留在授权档」的记录，并重读 V-R1 至 V-R6。

### 7.4 双人在场要留下的记录

| 项 | 记录 |
|---|---|
| 在场区间 | 开始与结束的 CST 时刻，覆盖前置留证、选定档、行为探针、5 分钟计数、演练闭环 |
| 执行人 | B 线 Ops 姓名、工号。命令是此人输入的 |
| 见证人 | A/C QA 姓名、工号。此人复算了哪几份原始输出，按文件名列表 |
| 中途离开 | 离开时刻与当时停在哪一档。未完成格保持 **NOT RUN** |
| 批准人 | Human / 值班的书面档位。A/C 的签名不代替这一栏 |

## 8. 结论如何记录

每条只使用三个结论：

| 结论 | 何时写 |
|---|---|
| **PASS** | A/C 已从原始输出复算，且与该条期望一致。生产条的 PASS 只描述生产输出 |
| **CONDITIONAL** | 原始输出只覆盖该条的一部分，缺口写在同一格（缺工具门、缺真实握手、缺 5 分钟计数、演练未闭环、R2 没有逐字节证据、R3 不能称为关闭检查） |
| **NOT RUN** | 没有该条的原始输出。窗口未开、人未到齐、授权未写明，都写 **NOT RUN** |

补充规则：

- 不代签。签名栏留空，由本人在窗口记录上填写。本计划的表格不预勾。
- B 线的 CONDITIONAL、LAB 的 PASS、代理复核的 PASS，都留在它们自己的文件里，不写入本窗口的结论格。
- N/A 只允许出现在 §6.1 的 B-1 路由分类，并且要附原始响应与 Decision 行。N/A 不是第四种通过结论。
- 负向被放行不写 CONDITIONAL，写失败，并保持准入 **NOT ADMITTED**。
- 见证记录另写新文件：`.tasks/in-progress/AC7-AC8-WITNESS/witness-record-<窗口ID>.md`。不要把本计划改成签署页。
- 记录里保留原始输出的路径与哈希。哈希由 A/C 对原始文件重算，不抄 B 线清单。
- 本计划发布之后，M1 仍是已签署的那一版，准入仍是 **NOT ADMITTED**。窗口记录即使出现 PASS，也只关闭被复算的那些格，不自动构成准入。

### 8.1 开窗后由见证人填写的总表（现在全部是 NOT RUN）

| 项 | 结论 | 原始输出路径 | 复算人 | 日期 |
|---|---|---|---|---|
| AC7-08 生产负向 | **NOT RUN** | | | |
| AC7-09 生产 | **NOT RUN** | | | |
| AC7-09 B-1 路由分类 | **NOT RUN** | | | |
| AC8 选定档 | **NOT RUN** | | | |
| AC8 未选定档 | **NOT RUN** | | | |
| 演练闭环或事故停留 | **NOT RUN** | | | |
| 准入 | **NOT ADMITTED** | 本计划不改 | | |

```
A/C 见证人：____________________  工号：__________  签名：____________________  时间：__________（CST）
B 线执行人：____________________  工号：__________  签名：____________________  时间：__________（CST）
Human / 值班批准：______________  签名：____________________  时间：__________（CST）
```

## 9. 本计划不做的事

- 不连接生产，不跑迁移，不执行 AC7 探针，不执行 AC8 演练。
- 不修改产品代码、测试、workflow、部署脚本、`.env.prod`。
- 不合并、不代签、不把任何生产格写成 PASS。
- 不重开 M1，不重写 B-1 24h，不执行 D-10 的旧钥清理。
- 不把本文件当作 operator 授权或发布批准。

## 10. 来源

- [`docs/ops/handoff-to-ac-manager-20261212.md`](../../../docs/ops/handoff-to-ac-manager-20261212.md)、[`handoff-to-ac-manager-20261211.md`](../../../docs/ops/handoff-to-ac-manager-20261211.md)
- [`docs/ops/c1-enforce-readiness-package.md`](../../../docs/ops/c1-enforce-readiness-package.md) §4–§6
- [`docs/ops/c1-ac7-negative-matrix.md`](../../../docs/ops/c1-ac7-negative-matrix.md)
- [`docs/ops/c1-rollback-drill.md`](../../../docs/ops/c1-rollback-drill.md)、[`.tasks/completed/C1-AC8-DRILL/task-order.md`](../../completed/C1-AC8-DRILL/task-order.md)
- [`docs/ops/b-1-deploy-package.md`](../../../docs/ops/b-1-deploy-package.md) §9、§11、§12
- [`docs/ops/b-1-witness-signoff-sheet.md`](../../../docs/ops/b-1-witness-signoff-sheet.md)（签署留空的写法）
- [`docs/ops/sec-qa-c1-enforce-review.md`](../../../docs/ops/sec-qa-c1-enforce-review.md)（生产 AC7-08/09 与 AC8 在该次复核中为 NOT RUN）
- [`.tasks/in-progress/GAPA-R1-05/m1-joint-gate.md`](../GAPA-R1-05/m1-joint-gate.md)、[`qa-signoff-20261212.md`](../GAPA-R1-05/qa-signoff-20261212.md)
- [`.tasks/completed/E-6-PACKAGE/open-items-for-signoff.md`](../../completed/E-6-PACKAGE/open-items-for-signoff.md) §3、§4
- [`docs/ops/node-cert-rotation-confirmation-20261212.md`](../../../docs/ops/node-cert-rotation-confirmation-20261212.md)（批准条件；执行状态以 2026-12-12 同步为准，开窗时以观测关闭的原始计数为准）
