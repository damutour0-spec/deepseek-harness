# EAAGP-004-v2 · pd-mkt（Agent 市场）设计评审报告

- 评审对象：`.tasks/review/EAAGP-004-v2/pd-mkt/`（README + 01～08 + `prototype-mkt.html` + 35 张截图），README 标注 2026-11-11 / DRAFT
- 评审日期：2026-11-12（Asia/Shanghai，UTC+8）
- 评审依据（系统侧基线）：`business-flow.md`、`product-mode-integration.md`、`functional-spec.md`、`information-architecture.md`、`interaction-spec.md`、`ui-state-matrix.md`、`decision-log.md`、`OQ-closure-and-parallel-plan.md`、`pd-baseline-summary.md`、`module-parallel-launch.md`、`T4-task-orders.md`（T4-MKT），以及 `architect/` 下的 `architecture-design-package.md`、`usage-grant-contract.md`、`automation-subscription-contract.md`、`contract-rework/grant-subscription-state-machine.md`、`sec-approval-api-contract.md`、`execution-pool-and-dsh-registration.md`、`immediate-termination.md`、`joint-check-sec-flt.md`、`joint-check-rework-task.md`
- 严重度：**P0 阻断**（与已裁定决策或冻结门禁冲突，不改无法进入基线）/ **P1 重要**（核心流程或职责偏差、状态缺口，进入实现前必须解决）/ **P2 优化**（一致性、完整性、体验）
- 标注约定：引用基线原文的为"依据"；属于评审人判断、基线未明确要求的，统一标注 **【建议】**

---

## 0. 总体结论

**结论：有条件不通过，需返工后复审。** 视觉与交互骨架质量较高，但模块边界、"审批≠生效"状态模型和 Session 线申请入口三处与系统基线存在结构性偏差，暂不建议作为 MKT 设计基线冻结。

一句话：**页面画得很完整，但画了一部分不归 MKT 的页面（审批/授权管理），又漏掉了几块本该 MKT 负责的环节（DSH 申请、激活回执态、新版本升级、终止过程态）。**

| 维度 | 结论 |
|---|---|
| 集成关系 | ❌ 与 OQ-SEC-02（2026-11-11 已裁定）冲突：审批中心/授权管理归 SEC，pd-mkt 仍自建 MKT-06/08/11/12 及决策卡；与 AUTO（订阅）、FLT（池）、DELIV（会话启动）的边界有 3 处不清 |
| 核心流程理解 | ⚠️ 大方向正确（两条使用权并存、组织岗位主体、固定版本、只减不增、撤权即终止、无个人安装）。但有 5 处偏差，最关键的是"Session 授权由谁、在哪申请"和"审批通过即生效" |
| 核心职责 | 16 项中 **满足 3、部分满足 10、缺失/越界 3** |
| 页面完整性 | 16 页结构完整、状态矩阵覆盖面广。但原型存在职责分离（SoD）违例、冲突态仍可审批、EVENT-only 条目暴露会话申请、DSH 门禁语义与契约不一致等实质问题 |
| 问题计数 | **P0 × 2，P1 × 13，P2 × 22（共 37 项）** |

---

## 1. 评审范围与方法

1. 先读 pd-mkt 全部文档，再按集成 → 流程 → 职责 → 页面的顺序，逐条对照上述系统基线与 Architect 契约。
2. 原型方面：查看了 35 张证据截图中的 23 张（01/05/07/08/09/10/12/13/14/15/16/17/18/21/22/23/25/26/28/30/33/34/35）。另用 headless Chrome（1440×900）补渲染了 12 个未截图的路由/状态，存放在 `/workspace/eaagp/review-shots/`。
3. 证据完整性：已对 `07-screenshot-evidence.md` 登记的 35 张截图逐一复核 SHA-256 前 16 位与文件字节数，**35/35 一致**，尺寸均为 1440×900。
4. 时间口径：pd-mkt 定稿于 11-11。`contract-rework/*` 与 `joint-check-rework-task.md` 为 11-12 产出，与之相关的问题属于"基线已前进、设计需跟进"，并非设计师的理解错误，但同样是冻结门禁（joint-check-rework-task §4 第 3 项）。

---

## 2. 一、集成关系评审

### 2.1 MKT 在系统中的位置（基线口径）

- 依据 `product-mode-integration.md` 第 13 行：治理面负责上架、审核、授权/订阅审批、执行池与策略、终止与审计；消费面（DSH）负责发现、申请、会话式使用和自动化结果消费。
- 依据 `architecture-design-package.md` §5.3：MKT 的领域职责为 Listing / Authorization（Grant）/ Automation（Subscription 引用）/ Delivery 关联 / Tool 能力投影。
- 页面归属以 `OQ-closure-and-parallel-plan.md` §5 第 103 行、§6 第 114 行，以及 `pd-baseline-summary.md` §2 第 25 行为准：**P15 授权管理 / P05 审批中心 / P06 审批详情 / P07 密钥归 SEC；MKT 只保留申请向导 + 我的申请状态，审批/授权管理链接到 SEC，不重复建页。**

### 2.2 上下游契约对照

| 对接方 | 基线约定 | pd-mkt 现状 | 判断 |
|---|---|---|---|
| **SEC（审批/授权管理）** | 审批中心、审批详情、授权管理归 SEC；`/api/v1/approvals/*` 为唯一权威前缀（`sec-approval-api-contract.md` §1）；决策需要 `expectedPayloadHash` + `decision-nonce`（§7） | 自建 MKT-06 授权管理、MKT-08 授权详情（含审批决策卡与撤销）、MKT-11 订阅审批决策、MKT-12 市场审批聚合队列、MKT-05 上架审核决策；README §2 称 SEC 只负责"密钥与审计导出"；PD-MKT-04 仍列为待定 | ❌ 与已裁定决策冲突 → **P0-1** |
| **SEC（激活回执）** | 审批通过 → `ACTIVATION_PENDING`；只有 MKT 激活回执才置 `ACTIVE`，另有 `ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED`；页面以服务端 `effectiveState` 渲染（`grant-subscription-state-machine.md` §0、§7；`sec-approval-api-contract.md` §10） | 全包没有激活层状态；文案写"通过并生效""审批通过后 Grant → ACTIVE"；`06-design-handoff.md` 中审批成功语义写成 ACTIVE/REJECTED | ❌ → **P0-2** |
| **SEC（批量撤权）** | 新增第 4 类 kind `market-grant-bulk-revoke`，批量/租户级撤权需二次审批（OQ-SEC-05/08；joint-check-rework P0-1） | 未提及；单个撤销的角色写成"市场管理员" | ⚠️ → P2-19 |
| **AUTO（订阅/调度/复核）** | `module-parallel-launch.md` §2：AUTO 的 UI 范围是"订阅/调度/池/复核"；T4-MKT 又把 Subscription 纳入 MKT | MKT-09/10/11 完整建了订阅列表/向导/详情 | ⚠️ 归属不清，可能重复建页 → **P1-12** |
| **FLT（池/资源）** | 池定义归 FLT（D1；joint-check §6）；池读取用 R-06 `GET /api/v1/market/pools`，候选采用 D5 动态计算，跨池容量不可相加 | handoff 写 `GET /automation/pools`；订阅向导第 4 步展示"容量 8·当前使用 5·可用 3"（补渲染 `p_mkt-sub-wizard_v_step4.png`） | ⚠️ → P2-15 |
| **FLT（DSH 资源门禁）** | 列表端点对未注册/暂停/吊销资源返回 **200 + 空列表**；动作端点返回 403 `SHR_RESOURCE_NOT_REGISTERED / SUSPENDED / ATTESTATION_EXPIRED / REVOKED`；fail-closed，没有"证明未知"态（`execution-pool-and-dsh-registration.md` §4.4；joint-check-rework §2 已确认） | 按"列表返回 403"设计 S-D；缺 SUSPENDED/REVOKED/ATTESTATION_EXPIRED；新增"证明 UNKNOWN → 目录只读" | ❌ → **P1-5** |
| **DELIV（会话启动）** | `architecture-design-package.md` §5.6：DSH 调 `POST /sessions`（E-01，DELIV） | DSH-03 启动走 G-09 `POST /market/dsh/tasks` | ⚠️ 两个入口并存 → P2-16 |
| **RUN（运行/终止/复核）** | P18/P19 归 RUN（OQ-PDRUN-01）；终止状态机见 `immediate-termination.md` §3 | MKT 页面只读投影 RUN，链接到运行中心 ✅；但撤权/停用结果页缺终止过程态 | ⚠️ → **P1-8** |
| **SEC（审计）** | MKT-F14 / REQ-MKT-010 / IA `MKT-P14 /market/audit`；架构 §5.5 MKT-API 19/20 | 01 §3 以"SEC PD 主责"排除 P14，但 OQ-SEC-02 与 pd-baseline §2 均未把 P14 划给 SEC | ⚠️ 职责悬空 → **P1-11** |
| **DSH 独立客户端** | M-08：DSH 是独立客户端 | DSH-01～04 使用独立壳 ✅；但 DSH 导航"自动化"没有路由，回退到控制台目录（补渲染 `p_dsh-automation.png`） | P2-21 |

**集成小结**：pd-mkt 把"市场域对象（Listing/Grant/Subscription）"与"市场域页面"等同了。基线的划分是：**对象权威在 MKT，审批/授权管理页面在 SEC，订阅调度视图可能在 AUTO，池与资源在 FLT。** 建议按"MKT 只做发现、上架、申请向导、我的申请；其他做深链"的原则重排 IA。

---

## 3. 二、核心业务流程理解偏差

| # | 偏差 | 设计中的表述（证据） | 基线表述（证据） | 影响 | 级别 |
|---|---|---|---|---|---|
| D-1 | **审批/授权管理归属理解偏差** | 01 §1 页面清单 MKT-06/08/11/12；README §2"SEC：密钥与审计导出"；08 PD-MKT-04 推荐"合并进 SEC 审批中心"但仍列为待定 | OQ-closure 第 103/114 行、pd-baseline 第 25 行已裁定归 SEC | 两套审批队列、两处撤销入口，审计与 SoD 校验点分裂 | P0-1 |
| D-2 | **"审批通过 = 生效"** | 原型 Grant 预览"审批通过后 Grant → ACTIVE"；决策按钮"通过并生效"（截图 15/23）；上架"通过并上架"（截图 09）；06 中决策成功语义写 ACTIVE/REJECTED | GS-INV-02、§7 effectiveState；SEC 契约 §3.2/§10："审批通过 ≠ 已生效"；joint-check-rework P0-5 | 审批人与申请人会误以为已可用；激活失败或回执丢失时 UI 显示成功，违背 fail-closed | P0-2 |
| D-3 | **Session 授权由谁、在哪申请** | Grant 向导只放在控制台（MKT-07）；PD-MKT-01 推荐"仅管理员/岗位负责人在控制台发起"，PD-MKT-02 推荐 DSH 按钮只给指引；但原型 DSH 卡片仍写"申请授权"，DSH-04 又展示"我的申请" | business-flow §10 S2（业务用户在 DSH 申请）；product-mode-integration §1 第 13 行、§6.1 第 105 行；functional-spec MKT-F18（第 201 行，"DSH D01/D02 + 后台 P15"）与 §12 第 251 行（业务用户 ○ 本人岗位）；interaction-spec DM-04（第 215 行）；IA D01（第 282 行）；架构 §5.7 第 364 行 `mkt.grant.request` 归业务用户/岗位成员 | 主流程入口被改写；DSH 的"发现 → 申请 → 使用"闭环断开；原型自相矛盾 | P1-1 |
| D-4 | **把版本升级当成已覆盖** | README 结论第 3 条称"新版本需新授权"已体现，但全包没有"有新版本可申请"、没有"基于新版本申请"入口，也没有 SUPERSEDE 提示 | REQ-MKT-006；PR-33；business-flow §3 第 8 步；interaction-spec DS-05（第 226 行）；usage-grant §3.2 | 新修订上架后，使用方无路径迁移；旧 Grant 长期停在旧版本 | P1-9 |
| D-5 | **撤权/停用"即时出终态"** | 截图 17 撤销后立即显示"3 会话·2 Lease·已标记 partial"；04 §3"终止结果摘要" | `immediate-termination.md` §3：TERMINATION_REQUESTED → TERMINATING → TERMINATED / TERMINATED_PARTIAL / TERMINATED_UNCERTAIN，外加 OFFLINE_HALTED 与补偿（§7）；ui-state-matrix S-TERM（第 184 行）、§7.3 第 4 条（第 207 行） | 终止中、终止不确定、离线节点等风险被隐藏；与"先失效、后终止"的审计口径不符 | P1-8 |
| D-6 | DSH 门禁语义理解为"列表 403" | 05 S-D：列表请求 403 `SHR_RESOURCE_NOT_REGISTERED` → 门禁页；DSH UNKNOWN → "目录只读" | execution-pool §4.4：列表返回 200 + 空；动作返回 403；不存在"证明 UNKNOWN"可读态 | 未注册资源会被渲染成"暂无条目"而不是 S-REG；"只读目录"破坏 fail-closed | P1-5 |

理解正确、值得肯定的部分：两类使用权并存且不互相替代；Grant 主体是组织岗位而非个人；固定 Release / Manifest 摘要；能力只减不增；`market-install` 已退役，全包没有个人安装路径；事件触发只限 SCHEDULE/API；暂停默认 DRAIN；RUN 投影只读；下架不追溯撤销已签发的 Grant（04 第 88 行）。

---

## 4. 三、核心职责满足度

职责来源：T4-MKT AC-1～3 与 REQ-MKT-001～010、`architect/module-impact-plans/mkt.md`、functional-spec MKT-F01～F24。

| # | 核心职责 | 评级 | 证据 / 缺口 |
|---|---|---|---|
| R1 | Listing / Revision 上架（来源资格、元数据、执行模式、能力上限、automationSpec） | **满足** | MKT-03/04 四步编辑器，含来源校验与 evaluation 门槛；小缺口见 P2-4 |
| R2 | 上架审核（`market-listing-review`、SoD、对比上一修订） | **部分满足** | 有审核详情与清单；缺审核队列页（导航直接进入单条详情）；首个修订显示"相对 rev 0"；"通过并上架"未体现发布回执；决策页归属需随 P0-1 确认 |
| R3 | 目录发现与详情（固定版本、证据、能力四段、防枚举 404） | **满足（控制台）/ 部分（DSH）** | MKT-01/02 完整；筛选维度少于 F01（P2-2）；缺 PR-15 敏感证据"需授权查看"（P2-3）；DSH 无详情页、无筛选（P1-6） |
| R4 | 下架 / 新修订 / 历史 | **部分满足** | 下架确认文案正确；缺被驳回 → 新修订、UNLISTED 行与重新上架、下架影响面（P2-4、P2-5） |
| R5 | UsageGrant 申请（岗位主体、裁剪、环境、固定版本、payloadHash、幂等） | **部分满足** | 控制台向导完整；DSH 申请缺失（P1-1）；岗位主体未按"本人岗位"收敛（P1-10）；裁剪默认预勾 6/10，与 PD-MKT-03/OQ-35 冲突（P1-13） |
| R6 | Grant 审批与生效 | **越界 + 缺失** | 审批页面应归 SEC（P0-1）；激活层状态缺失（P0-2）；原型 SoD 违例（P1-2） |
| R7 | 撤销即终止 | **部分满足** | 二次确认与原因必填 ✅；终止过程态缺失（P1-8）；批量撤权二次审批缺失（P2-19） |
| R8 | AutomationSubscription 申请与管理 | **部分满足** | 6 步向导、暂停 DRAIN/CANCEL_QUEUED ✅；失败/复核策略只读不可配（P2-10）；PENDING 详情数据混淆（P2-11）；归属可能与 AUTO 重叠（P1-12） |
| R9 | 新版本需新授权/新订阅（PR-33） | **缺失** | P1-9 |
| R10 | DSH 市场门禁与目录 | **部分满足** | 有 S-REG 门禁页；语义与契约不一致、缺暂停/吊销/过期态（P1-5） |
| R11 | DSH 我的岗位与启动前校验 | **部分满足** | 有门禁清单；缺 S-NOENV 与池级部署/Release/executor 检查（P1-7）；"即将到期"阻断启动（P1-7） |
| R12 | 我的申请状态 | **部分满足** | DSH-04 缺 REJECTED/退回 DRAFT/激活失败状态、时间线与原因（P2-13） |
| R13 | Tool / 能力投影（F15） | **满足** | MKT-02 能力四段分离，标注"SEC PEP 投影" |
| R14 | 市场审计（F14 / REQ-MKT-010） | **缺失（归属未定）** | P1-11 |
| R15 | 统一状态表达（F16：颜色 + 文本 + 图标） | **基本满足** | 三重表达一致；部分系统矩阵状态被标为"—"（P2-17） |
| R16 | `market-install` 退役与历史 | **部分满足** | 无安装路径 ✅；OQ-31 已裁定历史只读映射，pd-mkt 未体现（P1-13） |

合计：满足 3（R1、R13、R15），部分满足 10（R2、R3、R4、R5、R7、R8、R10、R11、R12、R16），缺失/越界 3（R6、R9、R14）。

---

## 5. 四、逐页审查

格式：页面 → 信息 / 状态 / 交互闭环 / 与系统矩阵和交互规范的一致性。只列出问题，没有问题的维度不展开。

### MKT-01 市场目录（截图 01）
- 信息：卡片包含固定 rev、评估、数据范围、可见/可申请/已授权/订阅四态，信息密度好 ✅。
- 筛选只有关键词、领域、执行模式、风险、授权状态；F01 / REQ-MKT-004 还要求场景、标签、所有者、兼容性 → P2-2。
- 状态：N/E/L/X/D/U 齐全，并有错误态截图 ✅。

### MKT-02 条目详情（截图 05）
- 执行模式同时显示 SESSION、EVENT、BOTH 三个标签，语义重复 → 【建议】只显示能力集合（SESSION / EVENT），BOTH 作为派生说明。
- 用户已授权时，"申请会话授权"仍是主 CTA；应改为"查看我的授权 / 基于新版本申请"（关联 P1-9）。
- 缺敏感证据"需授权查看"（PR-15）→ P2-3。
- 对称规则缺失：01 §4 规定"非 EVENT 条目不出现订阅入口"，但没有"非 SESSION 条目不出现会话申请入口" → P1-4。
- "可执行 ✓"出现在控制台，而执行实际发生在 DSH，口径不清 → 【建议】改为"可在 DSH 使用"。

### MKT-03 我的上架（截图 07）
- 被驳回的条目只有"查看原因"，没有"基于此创建新修订" → P2-4。
- 没有 UNLISTED 行，也没有重新上架路径；没有"已上架 + 新修订审核中"的双状态展示；缺 PR-04"待补全"标记 → P2-4。
- "撤回"按钮可见，但 SEC 契约 §8 规定 MVP 默认关闭 withdraw → P2-7。
- 下架确认没有显示影响面（活跃 Grant / 订阅数）；下架后已有 ACTIVE 订阅如何处理未定义 → P2-5、开放问题 Q6。

### MKT-04 上架编辑器（补渲染 `p_mkt-listing-editor_v_step1.png`）
- 结构完整 ✅。可见性枚举写 `TENANT_INTERNAL`，SEC 契约 §4.1 为 `TENANT / ORG_POSITION / PUBLIC` → P2-20。

### MKT-05 上架审核详情（截图 08/09）
- 首个修订显示"相对 rev 0"的 diff → P2-20。
- "通过并上架"未体现发布回执（Listing 同样走 ACTIVATION_PENDING，见 joint-check 第 231 行）→ P0-2。
- 没有队列页：导航"上架审核"直接进入单条详情；business-flow §4 第 2 步要求队列含 SLA、风险、提交人、修订号 → P2-6。
- 决策页归属需随 P0-1 确认：领域审核清单可以留在 MKT，决策动作走 SEC。

### MKT-06 授权管理（截图 10）
- 整页归属与 OQ-SEC-02 冲突 → P0-1。
- 若保留"我的申请"类只读视图：统计和筛选缺 DRAFT/REJECTED，被退回 DRAFT 的 Grant 不可发现 → P2-8。
- 状态矩阵中 S/U 标为"—"，而系统矩阵 P15 S = 岗位失效/过期、U = 生效状态未知 → P2-17 / P0-2。
- "新建授权申请"从这里进入时，第 1 步没有版本选择器（原型预绑定）→ P2-9。

### MKT-07 Grant 申请向导（截图 12/13/14，补渲染 step2）
- 第 2 步列出租户全部岗位及成员数，没有按"本人岗位"收敛，也没有岗位投影不可用态 → P1-10。
- 第 3 步裁剪默认预勾 6/10，与 PD-MKT-03 推荐 A、OQ-35"默认最小集"冲突 → P1-13。
- 第 4 步把幂等键暴露为可编辑输入；`allowedResourceIds` 为自由文本 → P2-9。
- 预览步骤以原始 canonical JSON 为主视图，"时效 48 小时·过期 INVALIDATED"把 EXPIRED 与 INVALIDATED 混为一谈 → P2-9、P1-3。
- 缺同主体同 Listing 重复申请或 SUPERSEDE 提示 → P1-9。

### MKT-08 授权详情（截图 15/16/17）
- 截图 15：申请人李四（pos.quality.manager）看到自己申请的"通过并生效"决策卡且按钮可用 → **P1-2（SoD）**；`expectedPayloadHash` 是可编辑输入 → P2-7。
- 截图 16：冲突横幅写"Grant 已回 DRAFT"，但状态胶囊仍是"待审批"，决策卡仍可用 → P1-3。
- 截图 17：撤销后立即显示终态 → P1-8。
- ACTIVE 态没有展示池级部署和执行环境可用性 → P2-8。

### MKT-09 自动化订阅列表
- 状态矩阵中 S/U 为"—"；系统矩阵 P16 S = 评估 stale，U = 生效回执未知 → P2-17 / P0-2。

### MKT-10 订阅申请向导（截图 18/21/22，补渲染 step4/step6）
- 第 4 步池容量按单池"容量/使用/可用"计算，与 D5"跨池不可相加、动态候选"不符 → P2-15。
- 第 5 步失败策略与复核策略只读展示、不可配置；时长以 ms 显示 → P2-10。
- `03-high-fidelity-ui.md` §2.10 把截图 21 标为预览步骤，07 中实为第 5 步 → P2-22。
- 订阅主体（业务负责人/部门）与系统执行身份未展示（product-mode-integration §3）→ P2-12。

### MKT-11 订阅详情（截图 23/25，补渲染 paused/unknown）
- 截图 23：PENDING 新订阅同时显示运行统计和"rev1 APPROVED ACTIVE"修订历史，新订阅与修改混在一起 → P2-11。
- 截图 23：申请人可见可用的决策卡 → P1-2。
- 截图 25：STOPPED 后仍显示"运行中 1 / 待复核 1"和"去复核"链接；停用时 AWAITING_REVIEW 运行如何处理未定义 → P1-8、开放问题 Q8。
- 编辑 ACTIVE 订阅（A-04 生成新 revision，需重新审批）期间旧 revision 是否继续运行，未说明 → 开放问题 Q7。

### MKT-12 市场审批（截图 26，补渲染 conflict）
- 整页与 SEC 审批中心重复 → P0-1。
- "待我审批"中出现当前用户自己的申请且"审批"按钮可用 → P1-2。
- "过期/参数变化 → INVALIDATED"混淆 EXPIRED 与 INVALIDATED → P1-3。
- 未包含 `market-grant-bulk-revoke` → P2-19。

### DSH-01 DSH 市场（截图 28/30）
- EVENT-only 条目（设备巡检助手、供应商风险日报）出现"申请授权"或"会话授权审批中" → P1-4。
- 无搜索/筛选（DM-02），无未授权条目的详情（DM-03）→ P1-6。
- 截图 30：门禁写"attestation 有效"，横幅却是"资源证明 UNKNOWN 目录只读"，且"申请授权"仍可点击 → P1-5。
- 冲突态为"—"，系统矩阵 D01 C = 版本冲突 → P2-17。

### DSH-02 我的岗位
- 缺 S-NOENV（ui-state-matrix 第 181 行、§7.3 第 2 条第 205 行；DS-01 第 222 行）→ P1-7。
- 缺 D01a 资源装配可用性（Grant + 资源 + 池 + executor）→ P1-7。
- 缺"有新版本可申请"（DS-05）→ P1-9。

### DSH-03 启动前校验（截图 33/34）
- 门禁清单缺池级部署、Release 签名、executor 检查 → P1-7。
- 截图 34：Grant"即将到期"即阻断启动，而胶囊仍是 ACTIVE；契约只在 `expiresAt` 到达时才过期 → P1-7。
- "使用岗位"选择器的含义（以哪个岗位身份归属会话）未定义 → 开放问题 Q4。
- 启动 API 为 G-09 `/market/dsh/tasks`，与 DELIV E-01 `/sessions` 并存 → P2-16。

### DSH-04 我的申请（截图 35）
- 缺 REJECTED、退回 DRAFT、激活失败等状态，缺时间线与原因（IA D04 第 285 行）→ P2-13。
- "查看"链接到 DSH 市场而不是申请详情 → P2-13。
- 冲突/stale/UNKNOWN 全部为"—"，系统矩阵 D04 C = 审批失效、U = 状态未知 → P2-17。

### 缺失的页面与状态（汇总）

| 缺失项 | 依据 | 级别 |
|---|---|---|
| DSH 条目详情页、DSH 申请向导 | DM-03 / DM-04、IA D01 | P1-1、P1-6 |
| 上架审核队列 | business-flow §4 第 2 步、IA P06 | P2-6 |
| 市场审计 P14（或明确归属） | MKT-F14、REQ-MKT-010 | P1-11 |
| 激活层四态 + 重试激活 | GS 状态机 §7 | P0-2 |
| S-NOENV、S-TERM 过程态 | ui-state-matrix §7.1 | P1-7、P1-8 |
| DSH 门禁 SUSPENDED / REVOKED / ATTESTATION_EXPIRED | execution-pool §4.4 | P1-5 |
| 新版本提示与升级路径 | DS-05、PR-33 | P1-9 |
| 角色切换演示（申请人/审批人/授权管理员/审计员） | IA G-3 | P2-18 |
| 错误态截图（目前只有目录有） | §7.3 走查标准 | P2-22 |

---

## 6. 问题清单

### P0 阻断（2）

**P0-1 模块边界与 OQ-SEC-02 裁定冲突**
- 证据：OQ-closure 第 103、114 行；pd-baseline-summary 第 25 行；pd-mkt 01 §1 页面清单（MKT-06/08/11/12）、README §2、08 PD-MKT-04。
- 影响：审批与授权管理重复建页；SoD/nonce/审计校验点分裂；与 SEC 设计包冲突。
- 修改：MKT-06/08 的决策与撤销、MKT-11 的决策、MKT-12 整页改为深链到 SEC 的 P05/P06/P15。MKT 保留申请向导、我的申请、领域只读详情（申请方视角）。README 中 SEC 的职责描述须更正，PD-MKT-04 标注"已裁定"。

**P0-2 未对齐"审批通过 ≠ 生效"的两层状态模型**
- 证据：`grant-subscription-state-machine.md` §0、§7、§10；SEC 契约 §3.2、§10；joint-check 第 231～232、268～270、302 行；joint-check-rework P0-5 与冻结门禁第 3 项。
- pd-mkt 现状：原型"审批通过后 Grant → ACTIVE""通过并生效""通过并上架"；06 中成功语义写 ACTIVE/REJECTED。
- 影响：激活失败或回执丢失时 UI 显示成功，违反 fail-closed，误导审批人与使用方。
- 修改：所有 Grant/订阅/Listing 状态位改为渲染服务端 `effectiveState`。补 ACTIVATION_PENDING / ACTIVATION_FAILED（含重试激活）/ RECEIPT_LOST（不得由前端计时判定）/ PARAM_CHANGED（重新审批）。决策按钮文案改为"通过"，结果区显示"待激活"。

### P1 重要（13）

| ID | 问题 | 证据 | 修改建议 |
|---|---|---|---|
| P1-1 | Session 授权申请入口偏离基线：业务用户应可在 DSH 按本人岗位申请；pd-mkt 只设控制台向导，PD-MKT-01/02 推荐取消 DSH 申请，原型又自相矛盾 | §3 D-3 所列 7 处 | 二选一并显式记录：①按基线补 DSH 申请向导（DM-04），审批在 SEC；②若坚持 A，须提交 Human 修改 business-flow / functional-spec §12 / 架构 §5.7，并删除 DSH"申请授权"按钮和 DSH-04 中 Grant 申请行 |
| P1-2 | 原型 SoD 违例：申请人对自己的申请看到可用的决策卡（截图 15/23/26） | PR-21；SEC 契约 §7.2 第 6 条；pd-mkt 04 §4 自己的规则 | 申请人视角隐藏决策区，显示"你是申请人，不能审批"；若页面迁往 SEC，同步到 SEC 原型 |
| P1-3 | 冲突态仍可审批，EXPIRED 与 INVALIDATED 混淆（截图 13/16/26） | 04 §4"INVALIDATED 决策按钮不可用"；SEC 契约 §3 状态集含 EXPIRED/WITHDRAWN/CONSUMED | 冲突时胶囊与按钮同步变更；分别定义 EXPIRED（超时）与 INVALIDATED（参数/版本变化）文案与动作 |
| P1-4 | EVENT-only 条目暴露会话申请入口（DSH-01、MKT-02） | product-mode-integration §5.1：executionModes 决定入口；usage-grant：executionModes 须含 SESSION | 增加对称规则"非 SESSION 条目不出现会话申请入口"，并在 01 §4 与原型中落实 |
| P1-5 | DSH 门禁语义与契约不一致：列表是 200 + 空而非 403；缺 SUSPENDED/REVOKED/ATTESTATION_EXPIRED；"证明 UNKNOWN → 目录只读"破坏 fail-closed（截图 30 自相矛盾） | execution-pool §4.4；joint-check-rework §2 | 增加资源自检状态来源（FLT 资源状态接口），据此渲染 S-REG/暂停/吊销/过期；空列表不得等同"暂无条目"；删除"只读目录"态，统一为门禁页 |
| P1-6 | DSH 缺未授权条目详情（DM-03）与搜索/筛选（DM-02） | interaction-spec 第 213～214 行；IA D01；business-flow §10 S1 | 补 DSH-05 条目详情（固定版本、能力上限、风险、数据范围、可用方式）及筛选 |
| P1-7 | DSH 启动前校验缺 S-NOENV、池级部署、Release 签名、executor；"即将到期"误阻断启动 | ui-state-matrix 第 181、205 行；DS-01；IA D01a；PR-27；usage-grant §4（到 expiresAt 才过期） | 补 S-NOENV 态与 D01a 装配清单；"即将到期"改为提示不阻断 |
| P1-8 | 撤权/停用缺终止过程态（终止中 / PARTIAL / UNCERTAIN / OFFLINE_HALTED / 补偿）；STOPPED 仍显示运行中与待复核 | immediate-termination §3、§7；ui-state-matrix S-TERM、§7.3 第 4 条 | 结果区改为终止进度投影（只读 RUN）；定义停用时 AWAITING_REVIEW 的处置 |
| P1-9 | 新版本升级路径缺失："有新版本可申请"、基于新版本申请、SUPERSEDE 提示 | REQ-MKT-006；PR-33；DS-05；business-flow §3 第 8 步 | 在 MKT-02、DSH-02、Grant/订阅详情补新版本提示与"基于新版本申请"；向导中补重复/替代提示 |
| P1-10 | Grant 主体选择未按"本人岗位"收敛；缺岗位投影不可用态 | functional-spec §12 第 251 行；OQ-28 已裁定 SEC 投影 | 业务用户只列本人岗位，授权管理员可选全部（△）；补投影不可用/过期态 |
| P1-11 | 市场审计 P14 被排除，但无归属裁定 | MKT-F14；REQ-MKT-010；IA MKT-P14；架构 §5.5 MKT-API 19/20；OQ-SEC-02 未覆盖 P14 | 提交 Manager 裁定：MKT 建 P14，或在 SEC 审计中心提供市场域视图并在 MKT 做深链；在 README 记录 |
| P1-12 | 订阅页面归属 MKT 与 AUTO 不清 | module-parallel-launch §2（AUTO：订阅/调度/池/复核）对 T4-MKT（Subscription） | 与 pd-auto 对齐：建议 MKT 负责申请向导与我的订阅，AUTO 负责调度视图，避免重复 |
| P1-13 | 已关闭 OQ 仍按"未决"处理，导致设计未落实裁定：OQ-28/29/31/32/33/34/35 | OQ-closure §1/§2；decision-log §J；README §7；08 §1 | 同步裁定：OQ-35 默认最小集（裁剪默认全不选）；OQ-31 历史只读映射（并指出与 usage-grant §10.6"不迁移"的冲突）；OQ-29 mTLS；OQ-28 SEC 投影 |

### P2 优化（22）

| ID | 问题 | 证据 / 位置 |
|---|---|---|
| P2-1 | 角色命名不一致："市场管理员" vs 基线"授权管理员"（P15、OQ-SEC-05） | 01 MKT-06；IA 第 268 行 |
| P2-2 | MKT-01 筛选维度不足：缺场景/标签/所有者/兼容性 | F01；REQ-MKT-004 |
| P2-3 | MKT-02 缺敏感证据"需授权查看" | PR-15；DM-03 |
| P2-4 | MKT-03 缺被驳回 → 新修订、UNLISTED / 重新上架、双状态展示、"待补全"标记 | 截图 07；PR-04 |
| P2-5 | 下架确认缺影响面数字；下架后 ACTIVE 订阅行为未定义 | business-flow 下架步骤；04 第 88 行 |
| P2-6 | 缺上架审核队列页（SLA/风险/提交人/修订号） | business-flow §4 第 2 步；IA P06 |
| P2-7 | 审批交互与 SEC 契约不一致：`expectedPayloadHash` 可编辑、nonce 获取未体现、withdraw 在 flag 关闭时仍可见、上架审核走独立路径 `/market/review-queue/{id}/decision` | SEC 契约 §1、§7、§8；截图 07/15 |
| P2-8 | MKT-06/08：缺 DRAFT/REJECTED 统计与筛选，退回草稿不可发现；ACTIVE 详情缺执行环境可用性 | 截图 10 |
| P2-9 | Grant 向导细节：从 MKT-06 进入时第 1 步无选择器；幂等键可编辑；`allowedResourceIds` 自由文本；预览以原始 JSON 为主 | 原型 MKT-07 |
| P2-10 | 订阅向导第 5 步失败/复核策略不可配置；时长以 ms 显示 | 截图 21；AU-01；automation-subscription 契约 |
| P2-11 | PENDING 订阅详情混入运行统计与已批准修订 | 截图 23 |
| P2-12 | 订阅主体（业务负责人/部门）与系统执行身份未展示；Event 线能力裁剪是否适用未说明 | product-mode-integration §3、§4.1 |
| P2-13 | DSH-04 缺 REJECTED/DRAFT/激活失败状态、时间线、原因；"查看"指向错误 | IA D04；截图 35 |
| P2-14 | 错误码命名不一致：`MKT_DSH_RESOURCE_UNREGISTERED`（functional-spec §11）vs `SHR_RESOURCE_NOT_REGISTERED`（契约）；05 中部分错误码在契约中不存在 | functional-spec §11；05 |
| P2-15 | 池 API 路径错误（应为 R-06）；池容量展示与 D5 不符 | 06 handoff；补渲染 step4 |
| P2-16 | 会话启动 API 两套并存（G-09 vs DELIV E-01） | 06；架构 §5.6 |
| P2-17 | 系统矩阵中有定义的状态被标为"—"：P15 S/U、P16 S/U、D01 C、D02 C、D04 C/U | ui-state-matrix §7.2；05 |
| P2-18 | 原型只有单一角色"市场管理员·审批人"，无法走查按角色可见性和 SoD | IA G-3 |
| P2-19 | 未体现 `market-grant-bulk-revoke` 与批量撤权二次审批（至少应链接 SEC） | OQ-SEC-05/08；joint-check-rework P0-1 |
| P2-20 | 上架审核首修订显示"相对 rev 0"；可见性枚举与 SEC 契约不一致 | 截图 09；SEC 契约 §4.1 |
| P2-21 | DSH 导航"自动化"为死链，回退到控制台目录，破坏 M-08 独立客户端 | 补渲染 `p_dsh-automation.png` |
| P2-22 | 03 §2.10 截图 21 标注错误；错误态截图只覆盖目录；D06 通知归属（审批结果/生效/终止/新版本）未确认 | 03；07；IA D06 |

---

## 7. 优点（值得保留）

1. 固定 Release / Manifest 摘要在所有页面一致可见，版本不可静默替换。
2. 能力裁剪矩阵设计清晰，"只减不增"有即时拦截。
3. Fail-closed 原则写入了设计总则；状态用颜色 + 文本 + 图标三重表达。
4. E0 / NOT RUN 标注诚实；35 张截图证据完整、哈希可复核。
5. 边界声明明确（RUN 投影只读、终止不从 MKT 发起）。
6. 交接文档详尽，H-MKT-01～11 回填清单可执行。
7. 全包没有个人安装路径，`market-install` 退役落实到位。
8. 危险操作统一二次确认 + 原因必填。
9. 事件触发只限 SCHEDULE/API；暂停默认 DRAIN。
10. 详情页统一 404，防枚举。

---

## 8. 修改建议清单（按优先级）

1. **【P0】按 OQ-SEC-02 重排 IA**：审批/授权管理页面移交 SEC，MKT 改为深链；更正 README §2 的 SEC 职责描述，PD-MKT-04 标记已裁定。
2. **【P0】接入两层状态模型**：全包改为渲染 `effectiveState`，补激活四态与重试激活；修改"通过并生效/通过并上架"文案和 06 中的成功语义。
3. **【P1】裁定并落实 Session 申请入口**（P1-1），同步修正 P1-4（SESSION 对称规则）与 P1-10（本人岗位）。
4. **【P1】修复原型 SoD 与冲突态**（P1-2、P1-3）。
5. **【P1】按契约重做 DSH 门禁**（P1-5），补 S-NOENV / D01a / 启动前检查项（P1-7），补 DSH 详情与筛选（P1-6）。
6. **【P1】补终止过程态与停用时复核运行的处置**（P1-8）。
7. **【P1】补新版本升级路径**（P1-9）。
8. **【P1】提交 Manager 裁定 P14 审计与订阅页面归属**（P1-11、P1-12）。
9. **【P1】同步已关闭 OQ 的裁定**（P1-13），特别是裁剪默认最小集。
10. **【P2】** 按 §6 P2 表逐项修订，重点是 P2-7（审批交互对齐 SEC 契约）、P2-13（DSH-04）、P2-17（矩阵状态补齐）、P2-18（角色切换）。
11. 返工后补齐错误态与新增状态截图，更新 07 证据表，再提交复审。

---

## 9. 给设计师的开放问题

- Q1：PD-MKT-01 推荐 A（仅管理员/岗位负责人在控制台申请）的依据是什么？是否已与 Human 确认？若确认，需要同步修改哪些基线文档（business-flow S2、functional-spec §12、架构 §5.7）？
- Q2：按 OQ-SEC-02，MKT-06/08/11/12 是否全部移交 SEC？申请方视角的只读 Grant/订阅详情是否保留在 MKT？
- Q3：上架审核的领域清单（MKT-05）留在 MKT、决策走 SEC，这个拆分是否可以接受？
- Q4：DSH-03 的"使用岗位"选择器是什么含义？一个用户有多个岗位、且多个岗位都有 Grant 时，会话归属于哪个岗位？
- Q5：P14 市场审计计划由谁实现？若归 SEC，MKT 的入口在哪里？
- Q6：Listing 下架后，已 ACTIVE 的订阅是继续调度、暂停还是停用？
- Q7：编辑 ACTIVE 订阅（A-04 生成新 revision）期间，旧 revision 是否继续运行？新 revision 被驳回时是否回到旧 revision？
- Q8：停用订阅时，处于 AWAITING_REVIEW 的运行如何处置（作废、保留待复核、自动拒绝）？
- Q9：订阅向导与 pd-auto 的订阅/调度页面如何分工？
- Q10：Event 线是否适用能力裁剪（product-mode-integration §4.1 写的是两条线共用）？订阅主体是否需要"业务负责人/部门"字段？
- Q11：会话启动以 DELIV `POST /sessions` 还是 G-09 `POST /dsh/tasks` 为准？
- Q12：OQ-31 裁定"历史只读映射到 Grant/Subscription"，与 usage-grant §10.6"不迁移"冲突，设计以哪个为准？

---

## 10. 严重度统计

| 级别 | 数量 | 编号 |
|---|---|---|
| P0 阻断 | 2 | P0-1、P0-2 |
| P1 重要 | 13 | P1-1～P1-13 |
| P2 优化 | 22 | P2-1～P2-22 |
| **合计** | **37** | |
