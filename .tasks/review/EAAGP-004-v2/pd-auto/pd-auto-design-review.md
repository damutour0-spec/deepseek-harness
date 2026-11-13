# T4-AUTO（pd-auto）设计评审报告

- 评审对象：`E:\work\deepseek harness\.tasks\review\EAAGP-004-v2\pd-auto\`（README + 01～09 + assets/evidence/prototype）
- 评审日期：2026-11-12（UTC+8）
- 评审方式：只读。逐份阅读 pd-auto 全部文档，对照系统级需求、ADR、Architect 契约、Manager 决策记录，以及相邻模块（MKT / FLT / RUN）的 PD 设计包。原型在评审方自己的机器上用 headless Chrome 渲染抽查，并核对了截图清单哈希。
- 说明：下文所有判断都标了出处（文件 + 章节/行），找不到系统级依据的地方会明确写出。

---

## 1. 结论摘要

### 1.1 总体评价

**页面层面的设计质量高，模块定位与系统基线不一致。**

做得好的地方：
- 把 AS-INV-01～09 这些契约不变量逐条翻译成了界面要求（01 §1.2）。
- 状态矩阵覆盖 8 类通用状态 + 10 类 AUTO 专有状态（04 §2～§5），"不静默丢弃 / 未复核不生效 / 停用即终止 / partial 不投递"贯穿每一页。
- 调度决策证据卡、停用影响清单、复核职责分离这几块设计扎实。
- 证据链真实可复核：44 张截图 SHA256 与清单 44/44 一致，原型、采集脚本、清单三份文件哈希与 07 §7 一致，自检确有 17 项。
- 边界和 NOT RUN 声明写得诚实。

主要问题出在**系统集成层面**：
1. **页面归属与系统级决策冲突。** pd-auto 把订阅（P16）、执行池（P17）、运行监控（P18）、复核（P19）整条链路都当作 AUTO 页面来设计。而系统决策已定：订阅归 MKT，池归 FLT，运行监控/复核归 RUN。结果是三组页面分别与 pd-mkt、pd-flt、pd-run 的设计重复，其中执行池还用了同一条路由。
2. **AUTO 自己的核心职责（调度器 / 派发队列）在 UI 里反而缺位。**
3. **复核时点和运行状态机存在理解偏差。**
4. **订阅向导缺少输出目标配置，也没有 Listing 选择入口。**

时间线也说明了原因：pd-auto 全部文件修改于 2026-11-11 15:25～15:44（用户电脑本地时间，UTC+8）。归属决策 OQ-PDRUN-01、OQ-FLT-01、OQ-A05（`OQ-closure-and-parallel-plan.md` §5，标注 2026-11-11）以及 D1～D5（同文件 §7，标注 2026-11-12）都记录在之后，该文件最后修改于 2026-11-12 10:54。所以这是**设计基线漂移**，不是设计者乱做。但结果一样：按现状冻结会产生互相冲突的基线。

### 1.2 结论

**不通过（建议定向返工后复审）。**

返工主要是"重新划界 + 迁移内容"，现有页面细节大部分可以复用：
- 订阅页并入 MKT-09/10/11，或作为它们的 AUTO 调度子区。
- 池页只保留 AUTO 视角的只读引用，或者删除，改为深链 FLT。
- 运行/复核页内容交给 RUN-01～04，AUTO 只提供调度决策组件和订阅侧摘要。
- 新增 AUTO 独有的"调度队列 / 调度器"视图。
- 修正复核时点与状态机。
- 更新 09 开放问题。

完成 §5 的"高"级问题后，可以按"有条件通过"再审。

---

## 2. 系统集成关系理解

### 2.1 系统级依据

| 主题 | 系统级结论 | 出处 |
|---|---|---|
| 板块设立 | "自动化与调度"是独立板块：订阅生命周期、ExecutionPool、触发→dispatchKey 去重→候选→LOAD_AWARE→建 Task/TaskRun、配额/排队/TTL、高风险复核、停用即终止 | `docs/adr/0007-automation-scheduling-module.md` 决策 1～6 |
| T4-AUTO 职责 | Scheduler、ExecutionPool 调度、配额/排队/TTL、复核、停用终止；主责目录 `governance/src/automation/`；依赖 T4-MKT / T4-FLT / T4-RUN；AC-1 幂等、AC-2 无容量排队/TTL、AC-3 停用即终止 | `.tasks/approved/T4-AUTO/task-order.md` §1/§3/§4/§5 |
| 订阅对象归属 | AutomationSubscription 表与 API 归 **T4-MKT**（"Listing/ListingRevision、UsageGrant、AutomationSubscription"，AC-3 Subscription 创建/审批） | `EAAGP-004-v2/T4-task-orders.md` L241–273 |
| 池归属（D1） | **FLT 拥有池定义/配置**（标签/兼容/容量/候选），AUTO 只调度使用 | `OQ-closure-and-parallel-plan.md` §7 D1；`architect/contract-rework/execution-pool-owner-fix.md` §0、§1 |
| 池页落位（D2/OQ-FLT-01） | 双入口同页，运行中心为主，Agent 市场/订阅页深链 | 同上 §5、§7 D2 |
| 职责分离（D3） | 池配置 = 平台运维；调度 = **AUTO 值班** | 同上 §7 D3 |
| 池成员/容量（D5） | 成员动态派生、不物化，不提供手工成员；容量按资源全局并发扣减，池页标注"跨池不可相加" | 同上 §7.1；`d5-pool-candidate-contract.md` §8 |
| P18/P19 归属（OQ-PDRUN-01） | 运行监控/复核队列归**运行中心（RUN）**，MKT 通过链接进入，不重复建入口 | 同上 §5 |
| OQ-A05（pd-auto 自己提的问题） | 池 DRAINING 页面归 **FLT**，AUTO 只展示/引用 | 同上 §5 |
| 审批页归属（OQ-SEC-02） | 审批归 SEC（治理中心·安全与审批）；MKT 只保留申请向导和"我的申请"状态 | 同上 §6 |
| AUTO 在调度链上的位置 | "AUTO Dispatcher：触发/去重/队列/评分/派发；依赖 FLT（池/候选）、RUN；不负责池定义、执行" | `execution-pool-owner-fix.md` L135 |
| 执行事实权威 | Task/TaskRun 归 RUN；MKT/AUTO 只存绑定投影 | `automation-subscription-contract.md` AS-INV-08、§3.4 |
| Event 业务流程 | E1 业务负责人申请订阅 → E2 审批 → E3 运维确认池容量 → E4 调度器建 Task → E5 PDP/PEP → E6 复核 → E7 停用 | `EAAGP-004-v2/business-flow.md` §10.3 |

### 2.2 集成关系图（按系统决策应有的形态）

```mermaid
flowchart LR
  subgraph MKT["MKT（Agent 市场）"]
    L[Listing / Revision<br/>EVENT 模式] --> SW[订阅申请向导 MKT-10]
    SW --> SL[订阅列表/详情 MKT-09/11]
  end
  subgraph SEC["SEC（治理中心）"]
    AP[审批 market-automation-subscribe]
    PDP[PDP 风险判定 / PEP 阻断]
  end
  subgraph FLT["FLT（运行中心·舰队与资源）"]
    POOL[执行池定义/配置 FLT-P01~P04]
    RES[DSHResource / attestation]
    CAND[候选查询 FLT-EXT-03]
  end
  subgraph AUTO["AUTO（调度器）"]
    TRG[触发器 SCHEDULE/API]
    DQ[派发队列 market_trigger_dispatch<br/>QUEUED/DUPLICATE/SKIPPED/REJECTED/CANCELLED]
    SCH[评分/配额/TTL/派发<br/>dispatchDecision]
  end
  subgraph RUN["RUN（运行中心）"]
    TR[Task/TaskRun 执行事实 RUN-01/02]
    RV[高风险复核 RUN-03/04]
    TM[终止/补偿 RUN-05/06]
  end
  SW -->|提交| AP -->|ACTIVE| SL
  SL -->|ACTIVE 订阅| TRG --> DQ --> SCH
  CAND --> SCH
  POOL --> CAND
  RES --> CAND
  SCH -->|创建 Task(mode=EVENT)| TR
  TR --> PDP --> RV
  SL -->|停用| TM
  TR -->|状态驱动 activeRuns| SCH
```

### 2.3 pd-auto 实际的集成理解

pd-auto 自己的设计（01 §2～§4）：在"Agent 市场"下建 4 个二级入口，共 9 页 + 5 个模态。

| pd-auto 页面 | 系统决策下的归属 | 与之重复的设计 | 冲突程度 |
|---|---|---|---|
| AUTO-P01～P03 订阅列表/向导/详情 | MKT（T4-MKT） | pd-mkt `01-page-inventory-and-ia.md` L22–24、L59–61：MKT-09/10/11（P16 列表、6 步申请向导、详情/审批） | 高：同一对象两套向导，步骤顺序也不同（MKT：选版本→触发→模板→池/调度→配额/输出/复核→预览；AUTO：触发→模板→池+配额→失败→复核→预览） |
| AUTO-P04/P05 执行池 + M04 DRAINING | FLT（D1/D2/OQ-A05） | pd-flt `README.md` L37–40：FLT-P01/P02 用**同一路由** `/market/pools`、`/market/pools/{poolId}`，另有成员候选页和新建向导 | 高：路由冲突 + 写操作越界（新建池、DRAINING、暂停资源） |
| AUTO-P06～P09 运行监控/详情/复核 + M02 终止 + M05 复核 | RUN（OQ-PDRUN-01） | pd-run `README.md` §1：RUN-01～04（`/runtime/runs`、`/runtime/reviews`），Action 用 `run.review.decide` | 高：入口、路由、Action 三处都不同 |

pd-auto 唯一提到边界的地方是 09 OQ-A05，并把池理解为"调度容量单元（AUTO）"（09 L70–72）。这与 D1"池定义归 FLT"相反。另外，pd-auto 没有引用 `business-flow.md`、`functional-spec.md`、`product-brief.md`、`product-mode-integration.md` 中的任何一份（全文 grep 无引用），系统级上下文主要来自 4 份 Architect 契约。

---

## 3. 业务流程理解与偏差

### 3.1 理解正确、表达到位的部分

- **固定版本 / 改参数即重审批**（AS-INV-01/03）：向导和详情常驻只读版本，没有"切 latest"入口（01 §1.2、05 §3.4）。
- **幂等去重**（AS-INV-04）：dispatchKey 和 DUPLICATE 可下钻（04 §2 S-DUP）。
- **无容量排队、TTL 拒绝、不静默丢弃**（AS-INV-05 / PR-29 / OQ-34）：显示位次和 TTL，拒绝时显示错误码（04 §2、§5.4）。
- **停用即终止 + 安全点 + partial + 已完成事实不改写**（M-07 / ADR-0012）：M01 列出五类影响（02 §10 M01），M02 写明"安全点，不是硬杀"。
- **partial 不按正常输出投递**（AS-INV-09）。
- **复核超时不自动通过、职责分离**（M-06）。

### 3.2 理解偏差

| # | 偏差 | pd-auto 的表述 | 系统依据 | 影响 |
|---|---|---|---|---|
| B1 | 模块定位：把 AUTO 当成"Event 线的完整控制台" | 01 §2：订阅/池/运行/复核都作为 AUTO 页面；P02 承担订阅申请 | 订阅归 MKT（T4-task-orders L241–273）；池归 FLT（D1）；P18/P19 归 RUN（OQ-PDRUN-01）；AUTO = Dispatcher（owner-fix L135） | 三处重复设计、路由冲突、Action 命名冲突 |
| B2 | 复核时点混淆：执行前闸门 vs 结果复核 | 04 §7：`DISPATCHING→AWAITING_REVIEW` 和 `RUNNING→AWAITING_REVIEW` 并存，复核通过一律 `→COMPLETED`；向导步骤 5 写"复核不占执行槽位"（原型 wizStep5）；但原型数据 EVT-0001 是 08:00:03 开始执行、08:04:15 产出结果后才进复核（02 §7 时间线） | 调度契约 §2："需人工复核 → 创建 TaskRun(AWAITING_REVIEW)，PEP 阻断副作用；**复核通过后转 RUNNING**"；OQ-33 建议"复核通过前不占执行槽位"；终止契约 §3.2：`AWAITING_REVIEW→APPROVED/REJECTED` | 执行前审批和执行后结果复核的副作用边界、槽位占用、通过后的状态完全不同；界面文案和原型自相矛盾 |
| B3 | 派发记录和 TaskRun 混成一个"运行"对象 | 06 §2.1 `AutomationRun（RUN 域投影）` 以 taskId 为主键，状态里又包含 QUEUED / DUPLICATE / SKIPPED / REJECTED；P07 路由 `/automation-runs/:taskId` 却要展示排队卡和拒绝横幅（04 §4）；原型里排队项 EVT-0003 已有 taskId | 调度契约 §2："去重发生在建 Task 之前"；§3 `market_trigger_dispatch` 以 dispatch_key 为主键，QUEUED / REJECTED / DUPLICATE / SKIPPED / CANCELLED 是**派发记录**状态，task_id 可为空 | 没有 Task 的派发记录（重复、跳过、拒绝、排队）在 UI 上没有合法落点，读模型无法实现 |
| B4 | 池操作语义归到 AUTO | 05 §5：新建执行池、DRAINING、恢复、资源"暂停"；P04 统计"总槽位/占用 72·39%"（02 §4） | D1 / D3 / D5：池配置归 FLT、由平台运维操作；容量跨池不可相加；不提供手工成员操作 | 越权写操作；容量口径错误 |
| B5 | 订阅审批放在 AUTO 页内完成 | 04 §6 / 05 §4："审批人可'审批通过（演示）'"；原型 approveSub 直接把订阅设为 ACTIVE | OQ-SEC-02：审批归 SEC，MKT 只保留申请和状态 | 审批入口重复，职责分离难以落地 |
| B6 | 订阅来源（Listing）环节缺失 | P02 只读展示固定版本，没有选择步骤；P01 "新建订阅"直接进向导 | business-flow §10.1/§10.3：Listing → 审核 → 市场 → 订阅申请；pd-mkt MKT-02 → MKT-10 传 listingId / revisionNo（需含 EVENT） | 无法回答"给哪个岗位版本建订阅"，也没有校验 Listing 是否支持 EVENT |

---

## 4. 核心职责满足度

按 T4-AUTO Task Order §3 Checklist 和 Demo 步骤逐项评估：

| 核心职责 | 满足度 | 说明 |
|---|---|---|
| Scheduler（触发、去重、派发） | **部分** | 有触发器配置、手动触发和 dispatchKey，但**没有派发队列/调度器视图**：看不到 market_trigger_dispatch 的全量记录（CANCELLED 只出现在映射表）；没有 `SCHEDULER_DOWN`（调度契约 §7）、`MISSED_SCHEDULE` / catchUp 补跑（§3 规则 2）、`DISPATCHING` 租约超时重置（§6.5）这些调度器自身状态（grep 均为 0 次） |
| ExecutionPool 调度（评分、候选） | **满足（展示层）** | P07 调度决策证据卡完整：候选、排除原因、评分、容量快照、稳定排序（02 §7、原型截图）。但原因码用的是 `CAPACITY_FULL` 等旧码，D5 契约已改为 `CAND_*`（d5 §C8） |
| 配额 / 排队 / TTL | **基本满足** | 配额条、位次/TTL、`EVT_QUEUE_TTL_EXCEEDED` / `SUB_QUOTA_EXCEEDED` 都有。缺跨订阅的配额/告警总览（调度契约 §5.2 的告警阈值无对应视图） |
| 复核 | **满足但时点有偏差** | 队列、详情、SLA、ESCALATE、职责分离都完整；时点问题见 B2。页面归属见 B1（应属 RUN） |
| 停用终止 | **基本满足** | M01/M02 影响清单好。缺 `TERMINATED_UNCERTAIN`（终止契约 §3.1/§4.2，grep 0 次）和非 partial 的 `TERMINATED` 终态（04 §7 状态图缺失）；暂停只体现 DRAIN，没有提供 `CANCEL_QUEUED` 选项（订阅契约 §4 pauseMode） |
| 失败处理（重试/死信） | **缺失** | 订阅契约 §9 要求"死信不自动重放，需人工**重放**动作（授权+审计）"；v3.2 §6 列了 `POST /automation/tasks/{id}/retry`，P18 范围包含"失败/重试/死信"（v3.2 L94、L115）。pd-auto 没有重试、重放、死信处置的任何操作（02/05/原型 grep 无结果） |
| 越界部分 | **越界** | 订阅 CRUD/审批（MKT/SEC）、池新建/DRAINING/资源暂停（FLT）、复核决策和终止主页面（RUN） |

---

## 5. 页面设计逐项问题

严重度：**高** = 不改会导致基线冲突或无法实现；**中** = 影响完整性/正确性；**低** = 体验或文档质量。

### 5.1 高

**H-1　页面归属与 MKT/FLT/RUN 重复，路由冲突**
- 出处：01 §2/§3；对照 `OQ-closure-and-parallel-plan.md` §5（OQ-PDRUN-01、OQ-FLT-01、OQ-A05）和 §7（D1/D2）；pd-mkt `01-page-inventory-and-ia.md` L22–27、L59–61；pd-flt `README.md` L37–40；pd-run `README.md` §1、`information-architecture.md` §1.1。
- 问题：P01～P03 ≈ MKT-09～11；P04/P05 与 FLT-P01/P02 同路由；P06～P09 ≈ RUN-01～04。
- 建议：
  1. 在 README 增加"系统位置与归属"章节（可参考 pd-flt 的 `integration-context.md`），逐页标明 Owner。
  2. 订阅：以 MKT-09/10/11 为唯一页面。AUTO 提供"调度与配额"tab、运行健康摘要、调度证据组件给 MKT 内嵌，向导步骤与 MKT 对齐成一套。
  3. 池：删除 AUTO-P04/P05/M04 的写操作，改为订阅详情和运行详情中的只读引用 + 深链 FLT-P02（D2）。
  4. 运行/复核：AUTO-P06～P09 迁入 RUN-01～04（或作为 RUN 视图的调度扩展），AUTO 只保留"调度决策卡、派发时间线、订阅来源"组件。
  5. 由 Manager 组织 MKT/FLT/RUN/AUTO 四方 PD 对一次页面归属表。

**H-2　AUTO 自身的调度器 / 派发队列视图缺失**
- 出处：01 §3（无此页）；04 §7；06 §2.1。依据：调度契约 §3/§6/§7、owner-fix L135、D3"调度 = AUTO 值班"。
- 问题：AUTO 独有的对象 `market_trigger_dispatch`（派发记录）和"AUTO 值班"这一角色在 UI 里没有落点。
- 建议：新增 AUTO 自有页面，例如"调度队列（Dispatch Queue）"，以 dispatchKey 为主键：
  - 状态：QUEUED / DISPATCHING / DISPATCHED / AWAITING_REVIEW / REJECTED / SKIPPED / DUPLICATE / CANCELLED；
  - 字段：attempts、last_error、租约；
  - 调度器健康：SCHEDULER_DOWN 心跳、调度延迟 p95、MISSED_SCHEDULE；
  - 跨订阅的配额/告警汇总（队列深度 >0.8×上限、无容量拒绝率 >5% 等，§5.2）；
  - 详情路由用 `/automation/dispatches/:dispatchKey`，有 taskId 时深链 RUN-02。
  - 补充"AUTO 值班"角色及其权限。

**H-3　复核时点与运行状态机偏差**
- 出处：04 §7、§8；05 §7；原型 wizStep5、EVT-0001 数据。依据：调度契约 §2 关键点、§9 OQ-33；终止契约 §3.2；business-flow §10.5。
- 建议：
  1. 先请 Human/SEC 确认复核时点：(a) 执行前闸门；(b) 结果生效前复核；(c) 两种都支持（由 reviewPolicy 区分）。
  2. 拆成两张图：**派发记录状态机**（AUTO）和 **TaskRun 状态机**（RUN 投影）。
  3. 复核通过的去向与时点一致：执行前闸门 → RUNNING；结果复核 → 输出生效。
  4. 补齐 `TERMINATION_REQUESTED`、`TERMINATED`、`TERMINATED_UNCERTAIN`、`CANCELLED`、`TIMEOUT_PARTIAL`、死信。
  5. 删掉或统一"复核不占执行槽位"与示例数据之间的矛盾。

**H-4　订阅向导缺输出目标配置和 Listing 选择**
- 出处：02 §2（6 步无输出目标）；05 §3.2；原型 wizStep2 只有"输出 schema"，wizStep6 的 proposal 里 `outputTarget` 是写死的。依据：订阅契约 §3.1 outputTarget、§5 审批载荷、§8 输出契约；PDP 依据"riskProfile + 动作 + 输出目标"（§5）；business-flow §10.3 E1。
- 问题：输出目标既是审批载荷、PDP 风险输入，也决定复核是否触发，但向导里无处配置；同时也没有选择 Listing / EVENT 版本的入口。
- 建议：
  - 增加"输出"步骤：type 单选 `SESSION_ARTIFACT | WEBHOOK | KB_WRITE | REVIEW_QUEUE`、config、requireCompleted、requireReviewed；KB_WRITE 标"需二次授权"；风险预览随输出类型联动。
  - 增加入口规则：只能从 Listing 详情（EVENT 修订）进入，或在第 1 步选择 EVENT 修订。
  - 若订阅迁入 MKT，把以上要求作为对 MKT-10 的对齐项。
  - 原型数据中的 `NOTIFICATION`、`SESSION_ARTIFACT + WEBHOOK` 组合不在契约枚举内（原型 L559/L581），需改为契约枚举，或提请 Architect 扩展为多目标。

### 5.2 中

**M-1　开放问题与评审卡已过期**
- 出处：09 决策项总览；08 §4 Q7。依据：`OQ-closure-and-parallel-plan.md` §1 A 类（OQ-32/34 已关闭）、§2（OQ-30/33 Human 已批准）、§5（OQ-A05 已决策归 FLT）；`decision-log.md` §J。
- 问题：OQ-A01（=OQ-34）、OQ-A07（=OQ-32）已关闭；OQ-A02 / OQ-A06 的主体（OQ-33 / OQ-30）已批准；OQ-A05 已决策。09 仍全部标为 PENDING，08 Q7 还在让 Human 重复决策。
- 建议：
  - 把已关闭项改为 CLOSED，注明决策编号。
  - 只保留残余细节：升级对象和 SLA 计时起点、超时后能否继续决策、补偿责任人与 SLA。
  - 08 删掉 Q7，Q1 改为"嵌入方式确认"。

**M-2　权限与 Action 模型冲突**
- 出处：01 §6；05 §9；06 §4；04 §5.4。依据：pd-run IA L103–104（`run.review.read/decide`）；OQ-SEC-02；D3。
- 问题：
  - 复核用 `mkt.automation.review`，RUN 用 `run.review.decide`；
  - `mkt.automation.approve` 与"在 AUTO 页审批"冲突；
  - 角色缺"AUTO 值班"，平台运维同时拥有池配置和终止权限，与 D3 的职责分离不符；
  - 订阅负责人能停用整个订阅（终止全部运行），却不能终止单条运行，逻辑不一致；
  - 运行/复核读取失败的错误码用 `MKT_RUNS_UNAVAILABLE` / `MKT_REVIEWS_UNAVAILABLE`，但数据权威在 RUN。
- 建议：与 SEC（T4-CGATE 注册表）和 RUN 统一 Action 命名；审批只做跳转；按 D3 重排角色矩阵；明确订阅负责人是否有单条终止权。

**M-3　缺少重试、死信重放、排队取消操作**
- 出处：02 §6/§7；05 §6；原型。依据：订阅契约 §9 死信段；v3.2 L94（retry API）、L115（P18 范围）；订阅契约 §4 pauseMode。
- 问题：没有"重试（生成新 TaskRun）""死信重放（授权 + 审计）""死信详情"；05 §6 允许"终止排队项"，但契约里排队记录没有 taskId，也没有对应 API；暂停只有 DRAIN。
- 建议：
  - 在派发队列页（H-2）提供"取消排队 / 重放死信 / 重试"，并写明幂等（新 dispatchKey 或新 TaskRun）和审计要求。
  - 暂停弹窗提供 DRAIN / CANCEL_QUEUED 二选一。
  - 与 RUN 确认死信、重试的 Owner（pd-run 有"死信"标签和"死信处置"弹窗）。

**M-4　手动触发（M03）缺少契约依据，幂等语义不清**
- 出处：01 §3 M03；02 §10 M03（弹窗里预先只读显示 dispatchKey）；06 §3 A-07。依据：订阅契约 §3.2 去重 bucket、§10 A-07（外部系统 API 触发）。
- 问题：
  - 契约里没有"控制台手动触发"。
  - 对 SCHEDULE 型订阅，手动触发的 bucket 未定义。如果 dispatchKey 在点击前就固定，第二次手动运行会永远返回 DUPLICATE。
  - 手动触发是否计入配额、是否要单独审计/权限，都没有说明。
- 建议：提给 Architect，定义手动触发的 bucket（如调用方幂等键 + 操作人）、配额口径、审计事件。界面上改为"输入/生成幂等键 → 提交后返回 dispatchKey"。

**M-5　池容量口径和池状态语义**
- 出处：02 §4（"总槽位/占用 72·39%""队列合计 16"）；02 §5 成员表"操作（暂停）"；06 §5.4（ACTIVE→PAUSED→DRAINING→CLOSED）。依据：D5（跨池不可相加）；`d5-pool-candidate-contract.md` §8；pd-flt `open-questions.md` OQ-FLT-03（DRAINING 语义仍 OPEN）。
- 问题：跨池汇总槽位违反 D5；PAUSED 与 DRAINING 的语义几乎相同（契约本身就有歧义，`execution-pool-and-dsh-registration.md` L67）。
- 建议：如保留任何池视图，只显示"本池成员可供并发"并标注"跨池不可相加"；去掉资源暂停操作；PAUSED/DRAINING 语义交 FLT/Architect 定义后再引用。

**M-6　缺模块级 Product Brief / Business Flow / Functional Spec / 系统定位文档**
- 出处：README §1 交付清单。依据：`docs/collaboration/06-DESIGN-COLLABORATION.md` §4 阶段二"必须输出：Product Brief、Business Flow、Functional Specification、IA、Wireframe、High-fidelity UI、Interactive Prototype、Interaction Specification、UI State Matrix、Design Handoff"；对照 pd-sec 有 `10-system-position-and-design-rationale.md` / `11-business-flows.md`，pd-flt 有 `integration-context.md` / `functional-points.md`。
- 问题：缺前三项，也没有系统位置说明。这正是 H-1 / B1 漂移的根因。
- 建议：补一份"系统位置 + 上下游 + 核心流程 + 功能点清单"，引用 `business-flow.md` §10.3 和 `product-mode-integration.md`。

**M-7　原型保真度低于文档描述**
- 出处：05 §3.1/§3.2 描述了 cron 合法性、至少 1 条 required 映射、输出 schema 必填等校验；原型 `wizNext` 只校验去重键和 maxConcurrency 两项（原型 L1550–1551）。
- 问题：步骤 6 的"6/6 通过"是静态文本；`submitWizard` 不创建新订阅，只跳到已有的待审批订阅；proposal 是写死的。
- 建议：在 README/08 中如实标注"向导校验和提交为示意"，或补齐校验逻辑，避免评审时误判交互已经完整。

### 5.3 低

| # | 问题 | 出处 | 建议 |
|---|---|---|---|
| L-1 | 字号过小：表头 8.8px、统计标签 9px、正文 10.5px | 03 §3 L330–331；06 §7 | 表头/标签 ≥12px、正文 ≥13px，按控制台规范复核（REQ-UI-006 可访问性） |
| L-2 | 截图复现参数写错：`?shot=pool-list`，原型预设是 `pools-list` | 04 §10 S-DRAIN 行 | 更正（其余引用经核对均存在于原型 SHOT_PRESETS 的 49 个预设中） |
| L-3 | 原型全局导航只有 6 项，缺"评估与运营""治理中心"，与 REQ-UI-001 的七工作区不一致 | 01 §2 导航树；原型侧栏 | 与全局 IA 对齐，或注明为原型简化 |
| L-4 | 错误码/原因码与契约不一致：`SUB_TRIGGER_DISABLED` 不在契约中（契约为 `SUB_TRIGGER_REJECTED`）；排除原因用 `CAPACITY_FULL` 等，D5 已改为 `CAND_*` | 05 §11；原型调度卡 | 对齐最新契约，或列入 06 §10 待确认 |
| L-5 | 订阅状态图缺 `PAUSED→EXPIRED`，REJECTED/SUPERSEDED 没有终止边（下方表格有） | 04 §6 | 与订阅契约 §4 状态图对齐 |
| L-6 | 统计口径"排队 1"，行内却显示"第 3 位"，易误读 | 02 §6 | 注明"位次为池内全局位次" |

### 5.4 证据抽查结果（通过）

- `evidence/screenshot-manifest.csv` 44 行，与 `assets/` 44 张图一一对应，SHA256 44/44 一致，没有清单外文件。
- `prototype/auto-console.html`、`capture-screenshots.ps1`、`screenshot-manifest.csv` 三份文件的 SHA256 与 07 §7 记录一致。
- 原型自检确有 17 个测试项；文档中引用的 `?shot=` 除 L-2 外都存在。
- 在评审方机器上抽查渲染了 `subs-list`、`run-decision`：布局与 03 描述一致，调度决策卡的候选/排除原因/评分清晰。
- 未核验：README §6 的链接检查结果（`checkedLinks=1618 broken=0`）没有重跑，因为评审为只读，不在用户电脑上执行脚本。

---

## 6. 需要用户/产品确认的问题

1. **AUTO 的 UI 定位**：AUTO 是否保留独立页面？建议只保留"调度队列/调度器健康"，其余以组件形式嵌入 MKT/RUN/FLT。还是完全不设独立入口？
2. **订阅页面权威**：以 pd-mkt 的 MKT-09/10/11 为准、AUTO 提供调度/配额子区，是否同意？两套向导的步骤顺序以哪套为准？
3. **复核时点**：高风险自动化是"执行前审批"（不占槽位，通过后才执行）、"结果生效前复核"（先执行，阻断输出），还是两者按策略并存？这会直接改变状态机和文案。
4. **手动触发**：控制台是否允许手动触发？谁有权限？是否计入配额？幂等键怎么定？
5. **停用时的待复核结果**（OQ-A03）：停用是否同时关闭待复核？是否需要"异步停用"？
6. **P0 优先级准入**（OQ-A04）：一期是否开放？审批人是谁？
7. **重试 / 死信重放 / 取消排队的 Owner**：AUTO（派发层）还是 RUN（执行层）？
8. **"AUTO 值班"角色**（D3）：具体人员和权限范围，与平台运维的边界。
9. 以下属于系统级依据缺失，需要 Architect/Manager 补：手动触发契约；派发记录的读 API（现有 S-01/A-08 只有以 taskId 为主键的运行接口）；池 PAUSED vs DRAINING 语义（OQ-FLT-03）。

---

## 附录 A：读过的文件

**pd-auto（全文）**：README.md、01～09、evidence/screenshot-manifest.csv、evidence/capture-screenshots.ps1、prototype/auto-console.html（向导、预设、自检部分），以及 assets 文件名与哈希。

**系统级上下文**：
- `README.md`（仓库根，前半部分）
- `docs/adr/0007-automation-scheduling-module.md`、`0008-dsh-resource-registration.md`、`0012-immediate-termination.md`
- `docs/requirements/REQ-UI-console.md`
- `docs/collaboration/06-DESIGN-COLLABORATION.md`
- `docs/architecture/企业Agent平台详细方案设计-v3.2.md`（检索 P16–P19 / 调度相关段）
- `.tasks/approved/T4-AUTO/task-order.md`（全文）、`.tasks/approved/T4-FLT/task-order.md`（检索）
- `.tasks/review/EAAGP-004-v2/T4-task-orders.md`（检索 T4-MKT/T4-AUTO 段）、`decision-log.md`（M-04～M-07、§H～§J）、`OQ-closure-and-parallel-plan.md`（全文）、`module-parallel-launch.md`（全文）、`business-flow.md` §10
- `architect/scheduling-and-capacity.md`（全文）、`architect/automation-subscription-contract.md`（全文）、`architect/immediate-termination.md` §1～§6、`architect/execution-pool-and-dsh-registration.md`（检索）
- `architect/contract-rework/execution-pool-owner-fix.md` §0～§2 + 检索、`architect/contract-rework/d5-pool-candidate-contract.md`（检索）
- `architect/module-impact-plans/flt.md`、`ui.md`、`run.md`（检索）
- 相邻 PD 包：`pd-run/README.md`、`pd-run/information-architecture.md`（部分）；`pd-mkt/01-page-inventory-and-ia.md`、`02-wireframe.md`、`03-high-fidelity-ui.md`、`04-interaction-spec.md`（检索）；`pd-flt/README.md`、`information-architecture.md`、`open-questions.md`（检索）

**已导出但未细读**：`AGENTS.md`、`DSH-项目结构与插件清单.md`、`docs/README.md`、`docs/architecture/企业Agent平台详细方案设计-v3.1.md`（核心方案，10 万字级，未读）、`docs/architecture/技术方案.md`（未读，owner-fix 称其 §8 为池归属唯一权威，本报告以 owner-fix 的转述为准）、`functional-spec.md`、`product-brief.md`、`.tasks/review/cross-domain-joint-review.md`、`manager-integration-review.md`（只检索了 AUTO 相关关键词，未命中）。


