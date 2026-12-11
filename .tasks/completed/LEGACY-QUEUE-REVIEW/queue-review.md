# LEGACY-QUEUE-REVIEW：旧遗留队列盘点与排期建议

- 日期：2026-12-04
- 性质：只读盘点。未改生产代码、未 SSH、未部署、未改 `.env.prod`、未重跑测试。
- 核对基准：本工作区起点 `1824527` 是 `origin/feat/eaagp001-ontology-skill` `9292f16` 的祖先。`1824527..9292f16` 不改 `.tasks/approved/` 各 Task Order，也不改 `governance/src/fleet-v1.ts`。阶段结论以主线已合并的 [`docs/项目归档-2026-12-04.md`](../../../docs/项目归档-2026-12-04.md)（随 PR #9 进入 `9292f16`）和各单正文后部记录为准。Task Order **标题行**经常停在 11 月中旬，与正文结项记录不一致；下文「当前状态推断」读正文和后续证据，不读过期标题。
- 开放 PR（2026-12-04 查询，base `feat/eaagp001-ontology-skill`）：#4、#6、#13 CONFLICTING；#5、#7、#8、#11、#12 MERGEABLE。均未合并。
- 任务简报写「授权 A 重试执行中」。仓内归档仍是授权 A/B **未批准 / HOLD**。本盘点没有生产操作，不把简报升级成已换镜像或已批准。
- 修订（2026-12-04，Kimi 复核）：C2-13 / task-33 改为已验收。复核后只再改一处同类误判：节点自动续租真机已在 2026-11-24 窗口通过，从残留清单删除。其余判定与排期不变；原 P2-9 撤回，不另排。

状态词：`待启动` 标题仍是 READY/ASSIGNED 且没有结项证据；`部分实现` 能力在主线但原单未关或范围没收完；`可能已过期` 阶段已关闭或被后决定取代，队列里还挂着；`需重新澄清` 产品目标是否还成立，现有证据不够单独关闭。

## 1. 逐项

### 1.1 `.tasks/approved/` 任务单

| 原 Task ID | 目标（一句话） | 标题行 | 当前状态推断 | 依据 |
|---|---|---|---|---|
| EAAGP-004 | 做 Marketplace 从岗位来源到上架、申请、审批、安装、升级、撤权、下架的详细设计，不写生产代码 | REVIEW／Manager-PASS，待独立 QA | 可能已过期 | 2026-11-09 Manager 设计评审 P1=0。D5 把 v1 设计包归档、按 v2.1 重做。后续最小市场闭环在 EAAGP-PHASE2-P1 的 P1-6。v2 市场链 2026-12-01 决策 C 暂缓 |
| EAAGP-101-STUDIO-IMPL | 六个 Studio 端到端实施（与设计单 EAAGP-001 分开） | APPROVED／IMPLEMENTED，独立 QA 与 Human 验收未完成 | 部分实现 | 2026-11-09 记入 `feat/eaagp001-ontology-skill`。2026-11-13 独立 QA **FAIL**（E1 无 seed 脚本、F1 侧边栏进不了 Connector/Schema、B1 文档列表 404）。现行树已有 `scripts/seed-demo-data.mjs`、`App.tsx` 的 Connector/Schema Studio 入口、`GET /api/v1/knowledge-studio/drafts/:draftId/documents`。这三处缺口看起来已补上，但没有新的独立 QA 把 FAIL 改掉。ESLint 收尾在单内记为 `d53c9bd` 完成；2026-11-13 QA 记 console lint 0 error。本次未重跑 lint |
| EAAGP-C2-LEASE | SessionLease 绑定 TaskRun：创建即绑定、RUNNING 前校验、续租与宽限、结束释放、过期不得记成功 | 标题仍是 APPROVED→ASSIGNED | 可能已过期（单内已 CLOSED） | §9.20（2026-11-23）：五条语义实现并真机验证，QA 增量 PASS。主线 `fleet-v1.ts` 默认 `LEASE_ENFORCEMENT=enforce`，缺 `leaseId`+`marketSessionId` 创建 TaskRun 返回 400 `TASK_LEASE_BINDING_REQUIRED`。CI 修复 PR #7 是给这条门补夹具，不是把门关掉 |
| EAAGP-P1-STABILITY | 过期注册令牌不再让已 enrolled 节点起不来；会话创建的授权决策落库并能在观测页看到 | 标题仍是 ASSIGNED | 可能已过期 | §9.5：QA **PASS**（2026-11-24）。task-51 修了无效令牌后续进程退出。真机「未 enrolled + 过期令牌」等项按单保持 NOT RUN |
| EAAGP-P1E305-OBSERVABILITY | 用库里的会话和执行证据做租户级列表/详情和控制台，不改 DSH 桌面 | 标题仍是 ASSIGNED | 可能已过期 | §10.14–10.16：QA 增量 **PASS**，E3-7 的 C3 关闭。历史会话缺执行事件、缺 PDP 行是预期。`runtime_session_ref` 正向当时生产为 0；后来 CI 基线失败正是因为夹具没有这列，说明列已在主线 |
| EAAGP-PHASE1-CLOSURE | 收口一期幂等、审计哈希、续租幂等原子性和决策索引，并写出未闭环项归属 | 标题仍是 ASSIGNED | 可能已过期 | [`docs/一期闭环-2026-11-24.md`](../../../docs/一期闭环-2026-11-24.md) 结论 PASS；[`docs/PHASE1-CLOSURE-QA-验收记录-2026-11-24.md`](../../../docs/PHASE1-CLOSURE-QA-验收记录-2026-11-24.md) 独立 PASS。其中 task-33（C2-13）已验收：`a78f77a`，`governance/src/delivery/lease-renewal.ts` 在同一事务里对续租幂等键取 `pg_advisory_xact_lock`（约第 757 行）；QA 跑 `lease-renew` 15/15，并发同键成功数=1。生产并发压测有意 NOT RUN，不另开卡 |
| EAAGP-PHASE2-P0 | 对象契约、Asset Model V2、Ontology M1，并用 ERP 真实场景验收 | 标题仍是 ASSIGNED | 可能已过期 | 2026-11-25 **P0 CLOSED**（Human 业务验收）。报告 `docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md`。生产准入没有因此打开 |
| EAAGP-PHASE2-P1 | Tool/Knowledge/Context 治理、RAGFlow/ContextForge PoC、MKT 最小闭环 | 正文 §5 曾写 P1-1 待启动，后文已改 | 部分实现（阶段关闭，尾巴还在） | 2026-11-27 技术/部署 **CLOSED**，生产 **NOT ADMITTED**。场景 A adopt 与 P1-C1 测试链 PASS；场景 B PASS WITH GAPS。Post-P1：节点 0008 PARTIAL；P1-C5 夹具 PARTIAL；P1-C6 到 2026-12-31 才复核；D-H 延期到 2026-12-31；D2 enforce 未做（即 C1） |
| T4-ASSET | Skill 内容寻址、ReleaseManifest、评估绑定 | READY | 可能已过期 | `completion-report.md`（2026-11-11）交付 AC-1～3 与 `skill-manifest` 测试。后续 P0/P1 把 Manifest 扩到 ONTOLOGY/KNOWLEDGE/TOOL。QA 终态是当时的 PASS_WITH_ISSUES 待复验，没有在本单里改成终验 PASS |
| T4-AUTO | 订阅触发后的调度、配额、复核、停用 | READY | 需重新澄清 | 2026-11-13 计划写 TC-AUTO-01 已入库。P1-6 做了订阅最小闭环。完整 Scheduler/配额/停用没有结项记录 |
| T4-CGATE | 把 C-01～C-07 扩到 v2.1 的 Action/主体/幂等/顺序 | READY | 可能已过期 | 设计门禁在 2026-11-10 复审为 C-01～C-07 全部 PASS（`cross-domain-joint-review.md` §10，open=0）。这是设计对齐，不是生产实施授权。单标题从未从 READY 改掉 |
| T4-DELIV | ReleaseManifest / SessionManifest / Loader / Ready 证据 | READY | 可能已过期 | `completion-report.md`（2026-11-16）记 E-01→E-03 在隔离库 E2 跑通。后续会话链、Knowledge Entry、节点卡 0009–0011 在 P1 继续做完技术验证 |
| T4-FLT | DSH 资源注册、证明、执行池、市场门禁 | READY | 部分实现 | `s1b-completion-report.md` 交付资源表、证明和 `SHR_*` 门禁；R-11/R-12 与密钥轮换 `KEY_PURPOSE_NOT_IMPLEMENTED` 除外。节点 attestation 后来有独立修复记录，不在这张 READY 单里 |
| T4-GW | Tool Gateway、ToolGrant、三种执行模式 | READY | 部分实现 | 2026-11-13 计划：TC-GW-01/02 已入库，部署层代理/防火墙 NOT RUN。P0/P1 的 MCP/QMS 网关是另一条链。Higress 按 D-4 暂缓 |
| T4-MKT | Listing、UsageGrant、AutomationSubscription 闭环 | READY | 需重新澄清 | 最小闭环在 P1-6，四眼两链 2026-12-02 PASS。决策 C 把 v2 市场链（Listing→Grant→Session→TaskRun 作为产品链）暂缓。本单若按「完整市场产品」读，不应开工 |
| T4-RUN | TaskRun 状态机 v2、Lease、证据 | READY | 可能已过期 | 能力落到 C2-LEASE、复核链和 OBS，不在这张 READY 单上单独结项。Lease 见 C2 |
| T4-SEC | v2.1 的 Action/审批 kind、Principal、密钥、撤权联动 | READY | 需重新澄清 | 四眼、PDP、Grant 关窗、G-F1/G-F2 已在后来的窗口关闭。Manifest/Lease/ToolGrant 信任库和「撤权后运行中会话终止」没有一张对应的本单结项。不要把四眼 PASS 写成 T4-SEC 全部 AC 通过 |

同目录还有两份索引，不是独立任务：

- `FOUR-DOMAIN-DESIGN-PLAN.md`：仍写 004 为 CHANGES_REQUIRED、W00 未退出。2026-11-10 门禁复审已经 open=0。这份总安排的「当前状态」过期，只作 11 月初设计节奏的历史。
- `FOUR-DOMAIN-DESIGN-BASELINE.json`：钉的是当时 HEAD 与文档哈希。输入早已变过，不能再当现行基线。

### 1.2 与主线的关系

**隐含完成（队列里还挂着，能力已经在主线上）：**

- C2-LEASE 的「创建必须绑定」：默认 enforce；创建缺 lease 为 400 `TASK_LEASE_BINDING_REQUIRED`；历史无绑定任务在 dispatch/start 为 409。PR #7 为此补冒烟夹具，说明门是活的。
- 一期三张收口单：P1-STABILITY、P1E305-OBSERVABILITY、PHASE1-CLOSURE，各自有 QA PASS。
- PHASE2-P0 阶段结项；PHASE2-P1 技术/部署结项。
- T4-ASSET / T4-DELIV / T4-RUN 的核心对象（内容寻址 Manifest、会话 Manifest、Lease）已进入后续阶段，而不是停在 READY。
- EAAGP-101 的三处 2026-11-13 阻塞（seed、侧边栏、文档列表路由）在现行树中已有对应文件或路由。未做新的 QA 签收。
- 跨域设计门禁 C-01～C-07：2026-11-10 DESIGN_ALIGNED。`FOUR-DOMAIN-DESIGN-PLAN.md` 和 `manager-integration-review.md` 的文首没有改。

**被新决定取代（不要按原单重启）：**

- D1-3 生产启用。门默认关；PR #5 仍开着，结论是维持不启用。0.35 不能分开可回答与无关。不要和 C1 enforce 同一窗口。
- v2 市场链。决策 C 暂缓（`docs/ops/project-board-2026-12-01.md`）。节点 0011 的 v2 工件激活 PASS 不等于市场链完成。EAAGP-004 v1 设计包和 T4-MKT「整链开工」都被这条决定盖住。
- EAAGP-004 v1。D5：旧设计归档，改走 004-v2。004-v2 又被 P1 最小闭环和「市场链暂缓」盖住一层。
- 四领域设计单的「待 Human 把 11 月设计包验收为现行契约」。P0/P1 已按后来的 ADR 和真机证据落地。2026-11-16 可实施性评审还记下版本号前缀、semver、Action 名和设计包不一致。那份设计包不能再当作现行施工图。

**仍有真实业务价值（但多数不在这些旧单的标题范围内）：**

- 生产准入仍是 NOT ADMITTED。旧队列里没有任何一张单被授权去打开它。
- C1（`RUNTIME_IDENTITY_MODE=enforce`）仍是准备。开放 PR #12（见证人基线，可合并）、#13/#6/#4（与主线冲突）。与 PHASE2-P1 的 D2/P1-C4b 是同一件事，不要另开一张 Lease 或市场单去夹带。
- CI 基线仍红。PR #7 可合并、未合并，且明确禁止当作生产变更。它碰的是 lease 夹具、QMS 定时器和 Manifest 夹具，和本队列里任何「再改 fleet 或 Manifest」的想法冲突。
- 节点 0008 Machine 级 `RESIDENT_CONFIG` 在 12-04 归档仍是 PARTIAL（12-01 看板曾把它写进已完成，以更晚的归档为准）。目标日 2026-12-05。这是 PHASE2-P1 的尾巴，不是新功能。
- AP-2 的 T3/T4、四眼负向路径（同人第二票、申请人自批、nonce 复用）、真实 REJECT：归档写明 NOT RUN。
- T4-GW 部署层、T4-AUTO 完整调度、T4-SEC 撤权联动：价值取决于 Human 是否还要这些 v2.1 范围。证据不够单独开工。

C2 在 2026-11-23 关闭时列出、其后没有新的通过记录、因此仍是 NOT RUN、且不重开整单的只有三项：AC-7 宽限终止的生产触发（2026-11-24 窗口未等到宽限结束；一期闭环写明 Human 已接受 NOT RUN）、AC-12 授权反例真机、ToolGrant 撤销（契约 N-4；`docs/contracts/lease-vs-authz.md` 仍写仓库无 `tool_grant` 验签，不得用 MKT Grant 代替）。C2-13 不是残留：task-33 已于 2026-11-24 验收（见上表 PHASE1-CLOSURE）。节点自动续租真机也不是残留：[`docs/节点维护窗口-记录-2026-11-24.md`](../../../docs/节点维护窗口-记录-2026-11-24.md) Phase C 记会话 `ses.1795495348865.400a4202` 上 `seq` 1→2、`generation` 保持 1。

## 2. 排期建议

原则：C1 窗口和 PR #7 收口之前，本队列不排任何会改 `governance/src/fleet-v1.ts`、lease 夹具、RIT、Manifest 签发或 `.env.prod` 的实现。文档台账可以现在做。生产准入不因为清队列而打开。

| 优先级 | 顺序 | 项 | 做什么 | 和 C1 / CI 的关系 | 需要 Human 确认 |
|---|---|---|---|---|---|
| P0 | 1 | 台账关闭，不写代码 | 把已结项单从 `approved/` 的「可分配」语义里拿掉：C2-LEASE、P1-STABILITY、P1E305、PHASE1-CLOSURE、PHASE2-P0，以及 P1 技术阶段本身 | 无代码冲突。不要趁手改 fleet 或测试 | 是否授权只移动任务目录、改正文标题，不改历史证据原文 |
| P0 | 2 | 明确不做 | D1-3 启用、v2 市场链、按 EAAGP-004 v1 或 T4-MKT 重开市场产品、重开 C2 实现 | D1-3 不得与 C1 同窗。市场链不得借 C1 换镜像夹带。C2 门保持 enforce，等 PR #7 自己收口夹具 | 确认这四条维持不变。若要改，另下 Task Order |
| P1 | 3 | 让出 C1 与 CI | 授权 A/B、PR #4/#6/#12/#13、PR #7 继续由各自任务收口 | 本队列让路。#7 未合并前不要再改 lease/QMS/Manifest 夹具 | 授权 A 仍未在归档里批准。重试是否继续，不由本盘点决定 |
| P1 | 4 | EAAGP-101 复验或豁免 | 只复验 2026-11-13 的 E1/F1/B1 是否仍 FAIL，并决定要不要 Human Demo | 范围应停在 Studio/console。不要绑进 #7 | 复验，还是书面豁免旧 FAIL |
| P1 | 5 | 节点 0008 | 若仍要 Machine 级 `RESIDENT_CONFIG`，排在授权 A 使用的节点窗口之外 | 同一台节点不要和换镜像/重启治理叠在 12-05 一天 | 是否允许滑过 2026-12-05 |
| P1 | 6 | 只读缺口，单独窗口 | 四眼负向、AP-2 T3/T4、P1-C5 夹具回归 | 需要生产或准生产数据时，不与 enforce 切换同窗 | 每条单独授权；未授权保持 NOT RUN |
| P2 | 7 | 设计包处置 | EAAGP-001/002/003 与 004 v1：标为历史档案，现行契约以 P0/P1 ADR 和结项记录为准 | 纯文档 | 是否正式标 SUPERSEDED。未确认前不要删评审材料 |
| P2 | 8 | v2.1 残片 | T4-AUTO 全调度、T4-GW 部署层、T4-SEC 撤权联动、T4-FLT 的 R-11/R-12 | 开工前先写新单。T4-SEC/T4-GW 若改 PEP 或 Gateway，避开 C1 | 这三项还是不是产品目标 |
| 不做 | — | D-H、PG 轮换、P1-C6 | D-H 复审 2026-12-31；PG 轮换 NOT RUN（PR #11 只是准备）；测试资产保留到 2026-12-31 | 都不进本队列的实现排期 | 到期再看，不提前执行 |
| 撤回 | — | 原 P2-9 C2-13 | 不排期 | 已验收，见 §1.1 task-33 / `a78f77a` | 无。不要再开续租幂等原子性实现卡 |

建议的时间顺序：现在只做 P0 的确认 → C1 准备与 PR #7 各自收口 → 101 复验（可与 C1 并行，只要不改治理运行时）→ 0008 与四眼负向/AP-2 T3/T4 按新窗口 → P2 等 Human 点名再开。

## 3. in-progress 与 review 的处置

### 3.1 `.tasks/in-progress/EAAGP-001-dev-d-eslint-fixes.md`

**关闭，不续作。** 这是 2026-11-09 前后 Developer D 的 `no-explicit-any` 清单。EAAGP-101 已把该收尾记为完成（`d53c9bd`），2026-11-13 QA 记 console lint 0 error / 11 warning。文件还留在 in-progress，会让下一位执行者以为 lint 门还开着。本次未重跑 `npm run lint`。若 Human 要证据，另开一条只跑 lint 的只读检查，不要把这份清单当未完成编码。

### 3.2 `.tasks/review/`

| 对象 | 建议 | 理由 |
|---|---|---|
| EAAGP-001、002、003 | 关闭为历史设计档案，不续作、不并入新编码单 | 2026-11-10 门禁已对齐；2026-11-13 决策不冻结、仍 REVIEW；2026-11-16 可实施性评审有契约硬矛盾。实现已走到 P0/P1。Human 验收这三份 11 月设计包没有现行施工价值 |
| EAAGP-004 | 关闭 v1 设计评审，不补独立 QA | D5 已改走 v2；Manager-PASS 不是市场已上线 |
| EAAGP-004-v2 | 保留为契约与决策档案，不整包重开 | 平台 v2.1 的决策、T4 切片和后续实现都从这里长出来。市场产品链已被决策 C 暂缓。要动市场，新开单并引用决策 C，不要从 v2 目录接着写 |
| `manager-integration-review.md` | 归档参考 | 2026-11-06 文首仍是三项 REVIEW、C-01～C-07 OPEN。§10 之后的联合复审才是 11-10 的门禁结论 |
| `cross-domain-joint-review.md` 与 results/check/sequence | 保留，不要重跑当现行门禁 | 文首仍写 11-09 CHANGES_REQUIRED；§10 写 11-10 open=0。两段都要读。设计对齐不等于代码或生产验收 |
| `DESIGN-OPTIMIZATION-LAUNCH-PACKAGES.md`、`SESSION-LAUNCH-PACKAGES.md`、`project-plan-2026-11-13.md` | 关闭为历史启动包 | 启动方式已被 GOV-ORCA-001 取代（Human 批 Task Order 后由 Manager 起 Orca worker）。11-13 计划里的 M1–M7 日期和「T4 未开工」已过期 |
| `validation/` | 保留工具，不作为现行回归 | DESIGN-E0 只证明当时设计模型自洽 |

不建议把 review 目录并进某一个新 Task ID。并进去会把「设计草案」和「P0 已结项」写成同一个交付。

## 4. 过期或隐含完成清单

下列项应从「待执行队列」划出。划出不等于生产准入，也不删除证据。

1. EAAGP-C2-LEASE：单内 CLOSED；主线创建 TaskRun 强制 lease。C2-13（task-33，`a78f77a`）和节点自动续租真机（2026-11-24 窗口 Phase C）已经验收，划出残留。仍未执行且不重开整单的是 AC-7、AC-12 真机和 ToolGrant N-4，见 §1.2。
2. EAAGP-P1-STABILITY、EAAGP-P1E305-OBSERVABILITY、EAAGP-PHASE1-CLOSURE：QA PASS。
3. EAAGP-PHASE2-P0：阶段 CLOSED。
4. EAAGP-PHASE2-P1 的技术/部署阶段：CLOSED。Post-P1 尾巴另列，不把整单改回 IN_PROGRESS。
5. T4-ASSET、T4-DELIV、T4-RUN、T4-CGATE：能力或设计门禁已有后继证据，READY 标题过期。
6. EAAGP-004 v1 与四领域总安排的「W00 未退出」：门禁在 11-10 已对齐，v1 市场设计被 D5 和决策 C 取代。
7. EAAGP-001 ESLint 清单：实施单已记完成。
8. EAAGP-101 的 E1/F1/B1：现行树已有当时缺失的脚本、导航和路由。QA 报告仍是 FAIL，需要复验或豁免，不能直接改成 PASS。
9. D1-3 启用、v2 市场链：不是过期未做，是明确不做/暂缓。

## 5. 证据边界

- 未重跑 `npm test`、lint、DESIGN-E0 或任何生产探针。
- `post-p1-open-items.md` 在 `1824527` 上仍写 G-F1 OPEN、AP-2 未关。那些句子被 12-03/12-04 归档改写：G-F1/G-F2 CLOSED（真人 SSO），AP-1 已执行，AP-2 CLOSED（不含 T3/T4）。读开放项时以归档为准，不要只读旧清单文首。
- 归档原文的主线尖端是 `fdc84d8`。其后 PR #9、#10 已合并进 `9292f16`。PR #8（OBS-1 归因）仍 OPEN。
- 生产数字沿用归档与 2026-12-03 只读 preflight：镜像 `sha256:48684e18…`、迁移 70、`tenant_config` 1 行、healthz 200、enforce 未切、D1-3 关、准入 NOT ADMITTED。本次没有新探测。
