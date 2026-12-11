# pd-run（RUN 模块 · T4-RUN）设计评审报告

- 评审对象：`pd-run/information-architecture.md`（主），以及同目录 `README.md`、`wireframe.md`、`interaction-spec.md`、`ui-state-matrix.md`、`high-fidelity-ui.md`、`design-handoff.md`、`assets/*.png`（抽查 01/07/11/13/16/19）、`prototype/index.html`
- 系统依据：`business-flow.md` §10、`functional-spec.md` §8–§12、`information-architecture.md`（系统级）§10、`decision-log.md`、`open-questions.md` §5.3–§5.5、`OQ-closure-and-parallel-plan.md` §2/§5/§7、`T4-task-orders.md` T4-RUN/T4-AUTO/T4-DELIV、`module-parallel-launch.md`、`architect/immediate-termination.md`、`architect/module-impact-plans/run.md`、`architect/scheduling-and-capacity.md`、`architect/automation-subscription-contract.md`、`architect/resource-manifest-contract.md`；相邻模块 `pd-auto`、`pd-deliv`、`pd-sec`、`pd-mkt`、`pd-flt`
- 评审日期：2026-11-12
- 严重度：**阻断**（不改不能冻结基线或会把错误语义带进实现）／**重要**（冻结前应修正或明确决策）／**建议**（质量改进）

---

## 0. 总体结论

pd-run 设计包完整度高：页面清单、线框、交互、状态矩阵、交接文档、27 张截图、可运行原型齐全。"请求 ≠ 生效""已完成事实不改写""状态不只靠颜色""不提供手动续租"等横向约束落实得很好。问题集中在三处：

1. **系统集成**：P18/P19 归属已由 Manager 定为 RUN，但本包仍写"待协调"。pd-auto 同时在 `/market/automation-runs`、`/market/reviews` 设计了一套 P18/P19（AUTO-P06～P09），两包重复。Lease（与 DELIV DLV-C04 重复）和补偿队列（与 SEC P04 重叠，OQ-SEC-07 未决）也没有定下唯一权威。`run.*` Action 和 Architect 契约里的 `mkt.automation.*`、`mkt.session.terminate`、`mkt.compensation.*` 没有映射关系。
2. **核心业务理解有偏差**：
   - 把"派发队列（dispatchKey，Task 尚未创建）"当成 TaskRun 状态来展示；
   - 复核闸门的位置和语义含糊，样例里出现"复核前副作用已发生"；
   - 终止安全点的默认值、可选范围与 Human 对 OQ-30 的决定（A）不一致，却在追溯里写成"Human 已确认 SP0～SP3"；
   - "重试可选新发布"违反固定版本规则（PR-33）；
   - Event 运行被挂到 Grant 名下，混淆了终止触发源与目标对象的对应关系。
3. **页面细节**：复核"认领 / 超时升级 / 转会话"、补偿执行全过程、派发决策解释、输出投递状态都有缺口。原型的权限投影和 IA §4 不一致（运维可以做复核决策）。示例数据在线框、截图、原型之间有多处互相矛盾。

**判定：有条件通过，需修订后再提交 Human 冻结。** 阻断项 5 个、重要项 16 个、建议项 10 个，见 §4 汇总。

---

## 1. 与整个系统的集成关系

### 1.1 本模块在系统中的定位（评审理解）

| 维度 | 系统文件给出的事实 | pd-run 的处理 | 评价 |
|---|---|---|---|
| 权威对象 | `module-impact-plans/run.md` §1："RUN 是执行事实权威"，负责 `task_run` 状态机 v2、终止证据、复核状态、证据类型；"不复制 MKT 的 Grant/订阅"；"`AWAITING_REVIEW` 的决策来自 MKT `review_task` + SEC 审批；RUN 只承接状态与证据" | IA §1 定位一致；但 RUN-04 自己设计了决策 API `POST /api/v1/reviews/{id}/decide` + `run.review.decide`（handoff §1/§3） | 定位正确；复核决策权的归属与 Architect 口径冲突（F-I4） |
| Task Order 范围 | `T4-task-orders.md` T4-RUN：状态机 v2、**Lease 表与 API**、终止安全点/partial、证据回写；AC-1/2/3 | 页面覆盖了 AC-1/2/3 | 覆盖到位 |
| 页面归属决策 | `OQ-closure-and-parallel-plan.md` §5："OQ-PDRUN-01：P18/P19 归运行中心（RUN）；MKT 通过链接进入，不重复建入口"；"P22 归 DELIV，RUN 只引用"；"每个对象只有一个权威模块" | IA §1.1 第 1 行仍写"待 Manager 协调"；README §5 OQ-PDRUN-01、handoff §6 第 10 条仍列为未决 | 文档状态过期（F-I1） |
| 上游 | SEC（Decision/审批/职责分离/审计）、FLT（资源/池/Assignment）、MKT（Grant/Subscription 撤销、停用）、AUTO（调度/派发队列/复核策略）、DELIV（SessionManifest/Ready/Lease 激活）、GW（ToolRegistry `terminationPolicy`/`compensation.mode`/ToolGrant）、DSH（安全点执行、终止证据签名） | IA §6 只写了 MKT/SEC 的只读跳转（`sourceType+sourceId`）和"审计/运行台账"跳转 | 缺 AUTO/DELIV/GW/FLT/SEC 撤权批次的接口描述（F-I5） |
| 下游 | DSH D05（`information-architecture.md` §10.5："后台 P19 复核 → DSH D05：reviewTaskId、结果摘要、状态"）；MKT/AUTO 订阅页的运行投影（pd-mkt `04-interaction-spec.md` L100："不在 MKT 页面发起终止，跳转运行监控"） | 没有提到 D05；没有为 MKT/AUTO/SEC 提供带参深链的约定 | 缺口（F-I5、F-B9） |

### 1.2 集成类问题

**F-I1【重要】IA §1.1 / README §5 / handoff §6 对 P18/P19 归属的描述过期**
- 证据：IA L37"**待 Manager 协调**（见 README OQ-PDRUN-01）"、L38 路由"待定"。`OQ-closure-and-parallel-plan.md` §5 已经决定归 RUN，并要求"不重复建入口"。
- 修复：IA §1.1 改为"已决（OQ-closure §5，2026-11-11）"，路由确定为 `/runtime/*`。同时写明 Agent 市场 / 订阅页只放深链（例如 `/runtime/runs?sourceType=SUBSCRIPTION&sourceId=…`），不嵌入第二套视图。目前 IA L37 写的"可内嵌本设计的视图"与"不重复建入口"有冲突，需要删除。README 的 OQ-PDRUN-01 改为 CLOSED。

**F-I2【阻断】与 pd-auto 的 P18/P19 重复设计，且两包对同一状态的语义不一致**
- 证据：`pd-auto/01-page-inventory-and-ia.md` §2–§3 在「Agent 市场」下设计了 AUTO-P06/P07（运行监控 `/market/automation-runs`）和 AUTO-P08/P09（复核 `/market/reviews`），并在 L64 把「运行中心」画成空的兄弟入口。上游 `module-parallel-launch.md` L48/L50 让 RUN（"运行监控/复核/终止"）和 AUTO（"订阅/调度/池/复核"）都负责"复核"，这是重复的根源。两包的差异：
  - 复核超时：AUTO 用 `ESCALATE` 且"超时不自动通过"（AS-INV-06）；RUN 留作 OQ-PDRUN-03，没有给出状态（详见 F-P3）；
  - 运行详情：AUTO-P07 有"调度决策证据（候选/过滤原因/评分/容量快照）、输出投递"，RUN-02 没有（F-B7）；
  - 职责分离：AUTO 用"运行发起人/订阅负责人"，RUN 用"提交人"（F-P4）。
- 影响：开发会拿到两套相互矛盾的 P18/P19，违反"每个对象只有一个权威模块"。
- 修复：由 Manager 发起 RUN×AUTO 联合修订。RUN 作为 P18/P19 唯一页面，吸收 AUTO 的独有内容（dispatchDecision 解释、订阅上下文、输出投递状态、ESCALATE 语义）。AUTO-P06～P09 降为订阅详情里的"最近运行/待复核"只读投影 + 深链。上游 `module-parallel-launch.md` 的"复核"职责需要拆清：AUTO 负责复核**策略**（订阅 `reviewPolicy`），RUN 负责复核**任务的展示与状态**，决策动作的归属见 F-I4。

**F-I3【重要】Lease 页面与 DELIV 的 DLV-C04「SessionLease 监控」重复，权威模块未定**
- 证据：T4-RUN 包含"Lease 表与 API"（`T4-task-orders.md` L211）；`pd-deliv/page-inventory-ia.md` L54 设计了 DLV-C04 SessionLease 监控（KPI、列表、状态机）；`pd-mkt/README.md` L31 写"会话装载/Ready/Lease（DELIV）"；`pd-sec/01-page-inventory-and-ia.md` L27 写"RUN/GW/DSH：Lease/ToolGrant 失效"。Manager §5 没有裁定 Lease 归属。pd-run 自己在 `wireframe.md` §11 第 4 条也把这一点列为评审问题。
- 修复：提请 Manager 裁定 Lease 的唯一页面归属。按 T4-RUN 的技术主责，建议 RUN-07/08 作为权威页面，DLV-C04 改为 DELIV 证据链里的摘要 + 深链；反过来定也可以，但必须二选一，并同步修改 IA §1、§4、§9。

**F-I4【重要】`run.*` Action / API 与 Architect 契约的 `mkt.*` 口径没有映射；复核决策权归属不清**
- 证据：
  - `immediate-termination.md` §9：T-01 `mkt.session.terminate`、T-02 `mkt.automation.terminate`、T-05 `/market/compensations` + `mkt.compensation.read/manage`；
  - `scheduling-and-capacity.md` §8：S-01/02 `mkt.automation.read`、S-05/06 `/market/review-tasks` + `mkt.automation.review`；
  - `run.md` §1："复核决策来自 MKT `review_task` + SEC 审批"；
  - pd-run handoff §1/§3 全部使用 `run.run.control`、`run.review.decide`、`run.compensation.manage` 和 `/api/v1/task-runs|reviews|compensations`，全文没有出现任何 `mkt.*` 映射（`grep` 只在 IA L38 命中一次 `/market/`）。
- 修复：handoff §3 增加"提案 Action ↔ Architect 契约 Action"对照列，例如 `run.run.control`(terminate, EVENT) ↔ `mkt.automation.terminate`、(SESSION) ↔ `mkt.session.terminate`，`run.review.decide` ↔ `mkt.automation.review`。在 handoff §6 明确提问：复核决策写入 RUN 还是 MKT `review_task`？`reviewTaskId` 是否等于 SEC approvalId？（handoff §6 第 6 条已经提到，应升级为冻结前置条件。）

**F-I5【重要】跨模块入口和回传接口不完整**
- 缺少：
  1. **SEC 撤权批次**：`pd-sec` P04「撤权联动详情」(`/governance/revocations/:waveId`) 包含"补偿结果与关闭条件"，OQ-SEC-07 建议"补偿队列归 RUN，SEC 只读 + 决策入口"。RUN-05/06 既不接受 `waveId` 或 `revocationCommandId` 筛选，也没有回链。
  2. **MKT P15 / AUTO 订阅页**：撤销 Grant、停用订阅之后，要能跳到"该 Grant/订阅下的终止进度"。RUN-05 的筛选只有状态（IA §5 RUN-05），没有 `sourceType/sourceId`。
  3. **FLT 资源吊销**：`pd-flt/integration-context.md` L89 写"资源状态 → 运行中终止/Lease，FLT 不重绘运行监控"。RUN 需要提供 `resourceId` 筛选和回链；RUN-07 有 `resourceId` 参数（handoff L22），但 RUN-01 和 RUN-05 没有。
  4. **DELIV P22 / DLV-07 会话终止**：Session 运行的终止证据与会话证据链如何互链没有说明。
  5. **DSH D05**：P19 → D05 的数据传递（系统 IA §10.5）完全没有提及。
- 修复：IA §6 增加"外部入口/出口"表，列出每个外部模块的入参（`sourceType/sourceId/waveId/resourceId/sessionId`）、落点页面、返回路径，并在 RUN-01 和 RUN-05 的筛选里补上对应维度。

**F-I6【建议】与既有页面的关系可以更清楚**
- `OQ-closure` §7 D4 要求"既有 Node/Assignment/TaskRun 页只扩展入口/深链，复用不重绘"。IA §1.1 第 3 行说扩展 `RuntimePages.tsx` 的 Task/TaskRun 页，但 §2 又新增路由 `/runtime/runs`，同时保留"运行台账（既有）"。三个列表之间的关系（RUN-01 是不是替换旧 TaskRun 列表？台账和 RUN-01 的分界？）没有说清楚。
- 建议：用一张表说明"旧 TaskRun 列表 → RUN-01（扩展同一组件）；运行台账 = 全量历史检索（含成功）；RUN-01 = 异常工作集"。

---

## 2. 核心业务流程理解与核心职责

### 2.1 核心职责覆盖检查

| 核心职责（来源） | pd-run 落点 | 结论 |
|---|---|---|
| AC-1 AWAITING_REVIEW 可进入/退出（T4-RUN） | RUN-02 横幅、RUN-03/04 | 覆盖；闸门语义有偏差（F-B2） |
| AC-2 终止安全点/partial（T4-RUN；M-07；PR-32） | 终止弹窗、RUN-05/06 | 覆盖；安全点决策和 partial 语义有偏差（F-B3、F-B5） |
| AC-3 Lease 到期 fail-closed（T4-RUN；OQ-46/PR-44） | RUN-07/08 | 覆盖；权威归属待定（F-I3）；Event 运行是否有 Lease 不明（F-B8） |
| M-06 / PR-31：PDP 判定、PEP 阻断，**未复核不得产生外部副作用** | RUN-04 横幅 | 横幅文字正确，样例数据却和规则矛盾（F-B2） |
| PR-29：无容量排队 + 告警，不静默丢弃 | RUN-01 队列标签、告警 | 覆盖；队列对象理解有误（F-B1） |
| P18 内容：系统 IA §10.2"队列/运行/**成功**/失败/重试/死信、**调度决策**、终止、证据" | 无"成功"标签（OQ-PDRUN-07）；调度决策只是证据列表里的一行 | 部分覆盖（F-B7） |
| P19 内容："结果摘要、通过/驳回/转会话、SLA" | RUN-03/04 | 覆盖；超时、认领、转会话细节不足（F-P2、F-P3、F-B9） |
| E6"超时未复核 → 按策略阻断/告警，不默认通过"（`business-flow.md` §10.3） | 只有文案"超时不等于自动通过" | 缺状态与入口（F-P3） |
| 已完成事实不改写、`revokedAfterCompletion`（`immediate-termination.md` §5.4） | IA §6 规则 3 | 规则写了，页面没有展示位（F-P9） |
| 补偿：按 `compensation.mode` 分类，COMPENSATABLE 审批后执行，REQUIRES_MANUAL 进人工队列，有 SLA/责任人，失败有上限并进死信（§6） | RUN-05/06 补偿决策 | 只覆盖"决策"，执行过程缺失（F-P5） |

### 2.2 理解偏差

**F-B1【阻断】"队列"中的对象理解错误：派发队列在 Task/TaskRun 创建之前**
- 证据：`scheduling-and-capacity.md` §2 时序图写"SCH->>Q: insert dispatchKey(QUEUED)"，有容量时才"创建 Task(mode=EVENT)+TaskRun(DISPATCHING)"；关键点写明"去重发生在建 Task 之前"。§3 的派发状态是 `QUEUED|DISPATCHING|DISPATCHED|AWAITING_REVIEW|REJECTED|SKIPPED|DUPLICATE|CANCELLED`。§7 写"订阅停止/撤销 → CANCELLED（排队）/ 终止（运行中）"。
- pd-run 的做法：
  - RUN-01 队列标签把 `run.evt.0093` 作为一条 TaskRun 展示，显示位次/TTL（wireframe L61、L78）；
  - handoff §4 状态机把 `QUEUED` 列为 TaskRun 状态，并允许 `QUEUED → TERMINATION_REQUESTED`；
  - 原型 L1017 对 `QUEUED/DISPATCHING` 打开终止弹窗；
  - wireframe L336 甚至让排队中的 `run.evt.0093` 持有 `lease.002`（即将到期）。
- 影响：
  1. 列表主键用错（应为 dispatchKey 而非 runId）；
  2. 对排队项发起的是"终止"（安全点/partial 语义）而不是"取消"；
  3. `REJECTED(EVT_QUEUE_TTL_EXCEEDED/EVT_QUOTA_EXCEEDED)`、`SKIPPED`、`DUPLICATE` 这些回答"为什么没跑"的结果在 RUN 里完全看不到。
- 修复：队列标签改为"派发队列（来自 AUTO 调度投影）"，主键用 `dispatchKey`，并标注数据来源。排队项的动作改为"取消排队"（`CANCELLED`，不进入终止流程，不出现安全点）。增加"未派发（拒绝/跳过/重复）"子视图或筛选，或者明确跳转 AUTO。终止弹窗只对 `DISPATCHING`（已建 TaskRun）及之后的状态开放，具体以 Architect 的合法流转表为准。

**F-B2【阻断】复核闸门的位置与语义不清，样例和 PR-31 直接矛盾**
- Architect 内部有两种口径：
  - **派发前闸门**：`scheduling-and-capacity.md` §2"需人工复核 → 创建 TaskRun(AWAITING_REVIEW)，PEP 阻断副作用；复核通过后转 RUNNING"，§10 OQ-33 建议"复核通过前不占执行槽位"；`automation-subscription-contract.md` L232 相同；
  - **运行中闸门**：`immediate-termination.md` §3.2 `RUNNING --> AWAITING_REVIEW: 高风险（PEP 阻断）`。
- pd-run 的做法：采用运行中口径并加入"结果复核"解读。IA §6 规则 1"通过后 APPROVED → 转 RUNNING 或进入输出生效"是两头都不得罪的写法。截图 07 显示待复核的运行"3 步已完成·待复核后生效"，Lease ACTIVE 并持续续租，也就是占着资源和槽位等人。**截图 13 / wireframe L245** 中，被 `BLOCKED_BY_REVIEW` 的 `tool.mes.write_workorder` 副作用列显示为"**已发生** · REQUIRES_MANUAL"，而截图 07 同一调用显示"结果 BLOCKED_BY_REVIEW"，自相矛盾。
- 影响：复核人看到的是"计划还是结果"、复核期间是否占槽位/Lease、通过后是"继续执行"还是"投递输出"，这三点都决定复核详情页的结构。示例里"复核前副作用已发生"会给开发传递错误语义（违反 PR-31、AS-INV-06）。
- 修复：
  1. 提请 Architect 统一 AWAITING_REVIEW 的位置（派发前 / 工具调用前 / 输出前），pd-run 按结论只保留一种主路径；
  2. 修正所有样例：处于 `BLOCKED_BY_REVIEW` 的调用副作用必须是"未发生"，补偿列为"—"；
  3. 按结论标明复核期间是否持有 Lease/槽位；如果采用 Architect 建议的"不占槽位"，RUN-02 待复核态就不应显示 Lease ACTIVE 倒计时。

**F-B3【阻断】终止安全点与 Human 对 OQ-30 的决定（A）不一致，追溯却写"Human 已确认 SP0～SP3"**
- 证据：
  - `open-questions.md` §5.4 和 `OQ-closure` §2：OQ-30 = "**A. 当前工具调用完成后停止新调用**；外部副作用补偿"，对应 SP1_AFTER_CURRENT_TOOL；
  - pd-run IA §9 L221、ui-state-matrix §4 L118、handoff §7 L224 写的是"OQ-30 安全点 SP0～SP3（Human 已确认）"；
  - 弹窗对高风险默认选 **SP2_ABORT_TOOL**（wireframe L184"高风险工具默认"、截图 11"高风险默认"、README OQ-PDRUN-09"高风险默认 SP2"）。SP2 正是会产生"副作用未知"的选项（`immediate-termination.md` §4.3）。
- 另外，Architect 契约没有定义"操作员在请求里选择安全点"：§4.2 说的是"工具在 ToolRegistry 声明 `terminationPolicy`…运行时不得选择低于声明的强制级别""安全点判定必须在 DSH 本地执行"。由人在弹窗里选 SP0～SP3 是产品侧新增的能力。
- 修复：
  1. 追溯改为"OQ-30 = A（SP1 语义）已确认；SP0/SP2/SP3 分级来自 Architect proposed 契约，未经 Human 确认"；
  2. 默认值统一为 SP1。SP2 只在 Architect/SEC 确认后，作为工具策略允许的选项出现；
  3. 把"是否允许人选安全点"、"SP3 是否需要更高权限或双人确认"列为待决项（目前 SP3 只需同一个 `run.run.control` 加一个勾选框）。

**F-B4【阻断】重试允许"显式选择新的已批准发布"，违反固定版本规则**
- 证据：interaction-spec L26"选择版本策略（沿用冻结版本 / **显式选择新发布**）"；handoff §3 `versionPolicy（FROZEN/PIN）`；原型 L1420 `PIN = 显式选择新的已批准发布`。
- 冲突：
  - `functional-spec.md` PR-33"Session/Event 均固定岗位版本；新版本需新授权/新订阅或新审批，禁止静默替换"；
  - `automation-subscription-contract.md` AS-INV-03"订阅参数变更 → 新 revision 必须重新审批"；
  - pd-auto AS-INV-01"无切 latest/切换版本入口"；
  - `scheduling-and-capacity.md` §2"冻结版本：创建 Task 时由 RUN 域按 Assignment 派生并冻结"。
- 修复：删除 PIN 选项。重试只能沿用订阅/Grant 当前审批生效的版本；要换版本应引导到订阅修订（新 revision + 重审）。

**F-B5【重要】partial 语义混淆："部分完成"标记 ≠ `TERMINATED_PARTIAL` 状态**
- 证据：`immediate-termination.md` §3.2 规定 `TERMINATING → TERMINATED: safe point reached`、`TERMINATING → TERMINATED_PARTIAL: grace 到期，部分副作用未完成/未知`；§5 的 partial 是 `termination.partial.isPartial` **标记**。到达安全点正常终止但只完成 3/5 步，结果应是 `TERMINATED + isPartial=true`。
- pd-run 的做法：
  - B-P 横幅"部分完成 3/5 · 已终止"只绑定在 `TERMINATED_PARTIAL` 上（ui-state-matrix §3.9）；
  - RUN-06 样例在 `SAFE_POINT_REACHED 09:01:03` 之后又进入 `TERMINATED_PARTIAL 09:01:13`（wireframe L296–297、截图 16），和契约矛盾；
  - 同一条记录头部写"安全点 SP2_ABORT_TOOL"，时间线却写"AFTER_CURRENT_TOOL"（L290 对 L296）。
- 修复：把 `isPartial` 和终止状态拆开展示（状态 pill + "部分完成 n/m"标签）。修正 term.0006 样例：如果到达了安全点，就是 `TERMINATED + isPartial`；`TERMINATED_PARTIAL` 只用于 grace 超时。

**F-B6【重要】终止触发源和目标对象对应错误：Event 运行被挂到 Grant 名下；手工终止可以选择系统原因**
- 证据：`immediate-termination.md` §2"Grant 撤销 → 该 Grant 下所有 **Session**""订阅停用/到期 → 该订阅下运行中 **Event** 任务"。pd-run 的样例：
  - 弹窗对 `run.evt.0092` 预填"GRANT_REVOKED / agr.001（UsageGrant ID）"（wireframe L177–178）；
  - 截图 16 中 `run.evt.0089` 的 trigger 是 `system:grant-revoke`、reasonRef 是 `agr.001`（而 wireframe L275 同一条记录写的是 SUB_STOPPED）；
  - RUN-07 中 `run.evt.*` 全部关联 `agr.*`（wireframe L334–338，截图 19）。
- 另外，interaction-spec L49 让操作员在手工终止时从 `GRANT_REVOKED / SUBSCRIPTION_STOPPED / RESOURCE_INVALID / LEASE_EXPIRED / TIMEOUT / QUOTA_EXCEEDED` 中任选。这些是系统触发源，由 P15/P16/FLT/调度等自动发起，人工选择会产生"Grant 仍 ACTIVE 但终止记录说已撤销"的假事实。
- 修复：手工终止原因限定为 `MANUAL`（以及经 SEC 定义的 `SAFETY_POLICY`），并要求填写说明。系统原因只读展示，由触发源写入。全部样例按"Session ↔ Grant、Event ↔ Subscription"重新对齐。

**F-B7【重要】P18 的"调度决策"和"输出生效/投递"职责缺位，"成功"去向不明**
- 证据：
  - 系统 IA §10.2 P18 包含"成功…调度决策"；
  - `scheduling-and-capacity.md` L138 / `automation-subscription-contract.md` L313：dispatchDecision"供 P18 运行监控与 QA 复核"；
  - 输出契约 `requireCompleted/requireReviewed`，"输出失败 → 重试投递；超次数 deadLetter"（`automation-subscription-contract.md` §9）。
- pd-run 的做法：RUN-02 只在证据列表里放了一行 `DispatchDecision`（wireframe L161），没有候选、过滤原因、评分、容量快照的展示；没有输出投递状态和回执；"成功"被移到运行台账（OQ-PDRUN-07）。这样一来，复核通过后"结果生效"（E6）无处可见。
- 修复：RUN-02 增加"调度决策"区块（可以直接沿用 AUTO-P07 的设计）和"输出与投递"区块（`outputState`、投递目标、回执、投递失败重试/死信）。RUN-01 至少增加"最近完成（含已生效/投递失败）"视图或预置筛选，或者明确用深链跳台账并说明。

**F-B8【重要】Event TaskRun 是否有 Lease 没有依据**
- 证据：`resource-manifest-contract.md` §5 的 SessionLease 是会话级（`eaagp.session-lease/v1`）；`session-resource-delivery.md` §8"校验通过 → 激活 SessionLease"。没有找到 Event TaskRun 的 Lease 定义。pd-deliv DLV-C04 还特别说明了"与 policy_lease 的区别"。
- pd-run 给每个 Event 运行都配了 Lease（RUN-01 列、RUN-02 右栏、RUN-07 列表）。
- 修复：向 Architect 确认 Event 运行的租约模型（共用 SessionLease、使用 `lease-v1.ts` 的 policy lease，还是没有）。确认前把 Lease 列标注为"仅 Session/待定"，Lease 状态集合按契约补上 `ISSUED`（见 F-P8）。

**F-B9【重要】"转会话"的执行主体和落点不符合 Session 线**
- 证据：
  - `business-flow.md` §10.2 S5：Session 由**业务用户在 DSH** 启动，需要 Grant ACTIVE 和已注册资源（MKT-F19）；
  - 系统 IA §10.3 D05"待复核结果、**异常转会话**"；
  - `scheduling-and-capacity.md` §2"驳回 → DISCARD/TO_SESSION"。
- pd-run 的做法：interaction-spec L76 让复核人在控制台"生成新会话任务（新 runId）"。复核人通常没有对应 Grant，也不在 DSH 上。
- 修复：`TO_SESSION` 定义为"生成待办，投递到订阅负责人的 DSH D05，由持有 Grant 的业务用户在 DSH 启动会话"。RUN 只记录 `TO_SESSION` 和投递回执。驳回时还要区分 `DISCARD` 与 `TO_SESSION`。

**F-B10【重要】死信语义被扩展，且与 Architect 不一致**
- 证据：
  - `scheduling-and-capacity.md` §9：死信保留 payload 引用、默认 30 天，"不自动重放，需人工**重放**动作（授权 + 审计）"；
  - 死信来源包括调度失败、TaskRun 失败、**输出投递失败**；
  - `immediate-termination.md` §6.2"补偿失败…上限 + 死信"，指的是补偿任务的死信。
- pd-run 的做法：
  - handoff §4 把 `DEAD_LETTER` 作为 TaskRun 状态，并写"重试耗尽/**补偿失败** → DEAD_LETTER"，混淆了运行死信和补偿死信；
  - 处置选项新增了契约中没有的"**关闭死信**"（interaction-spec L27）；
  - RUN-01 的"失败与重试"标签提供手工"重试"，但自动重试由订阅 `failurePolicy` 驱动（wireframe 中"下次重试时间"），两者并发会导致重复执行。
- 修复：死信作为独立对象（`deadLetterId`），按来源（run/output/compensation）分类。"关闭死信"必须经 Architect/SEC 确认；如果保留，需要更高权限和关闭原因码。自动重试待执行时，手工重试按钮禁用或要求先取消自动重试。

**F-B11【重要】追溯引用错误较多（会误导门禁检查）**
- DD-25 实际是"Tool/Policy/Runtime 缺失 fail-closed"（`decision-log.md` L37），被拿来对应"Lease/执行阻断"（IA L224，ui-state-matrix L121）；
- DD-28 实际是"Ready 证据 → 激活 Lease"，被当作通用证据规则（IA L225）；
- DD-31 实际是"失败与部分**装载**"（PENDING），被当作"终止 partial 显式"（IA L225，ui-state-matrix L123，handoff L227）；
- DD-30 实际是"8 步资源交付流程"，被当作"驳回可转会话"的依据（IA L149，原文"M-06/DD-30"）；
- OQ-38：按 `open-questions.md` §5.5 消歧，"离线与立即终止"已重编号为 **OQ-46**，权威 OQ-38 是"本地工具参数约束/证据粒度/离线"（IA L223，ui-state-matrix L120，handoff L226，截图 19"离线策略 OQ-38"）。
- 修复：逐条更正。终止 partial 改为引用 M-07 / PR-32 / `immediate-termination.md` §5；Lease fail-closed 改为引用 PR-44 / OQ-46；转会话改为引用 M-06 / `business-flow.md` E6。

---

## 3. 功能页面设计完整性

### 3.1 页面清单与覆盖

| 页面 | IA | 线框 | 交互 | 状态矩阵 | 高保真/截图 | 原型 | 结论 |
|---|---|---|---|---|---|---|---|
| RUN-01 运行监控（5 标签） | ✓ | ✓ | ✓ | ✓ | 01–05 | ✓ | 队列对象有误（F-B1） |
| RUN-02 详情 | ✓ | ✓ | ✓（另有"归档"） | ✓ | 06–10 | ✓ | 缺调度决策/投递（F-B7）；FAILED 态出现"终止"（F-P10） |
| 终止弹窗 | ✓ | ✓ | ✓ | ✓ | 11 | ✓ | 安全点/原因问题（F-B3/F-B6） |
| 重试确认 | 未单列 | 无 | ✓ | 无 | **无截图** | ✓ | 补设计（F-P6） |
| 死信处置抽屉 | ✓ | ✓ | ✓ | ✓ | 26 | ✓ | 见 F-B10 |
| RUN-03/04 复核 | ✓ | ✓ | ✓ | ✓ | 12–14 | ✓ | 认领/超时/转会话缺口 |
| 补偿决策抽屉 | ✓（L81） | 只有一行文字 | ✓ | 只有冲突态 | **无截图** | ✓（L1444） | 补设计（F-P5） |
| RUN-05/06 终止与证据 | ✓ | ✓ | ✓ | ✓ | 15–17 | ✓ | 见 F-B5、F-P9 |
| RUN-07/08 Lease | ✓ | ✓ | ✓ | ✓ | 18–20 | ✓ | 归属/ISSUED（F-I3、F-P8） |
| 通用状态 | ✓ | ✓ | ✓ | ✓ | 21–25（冲突仅 14） | ✓ | 基本完整 |

### 3.2 页面类问题

**F-P1【重要】原型的权限投影与 IA §4 不一致（运维能做复核决策和补偿决策）**
- 证据：
  - IA §4：复核决策需要 `run.review.decide` + 职责分离；补偿决策需要 `run.compensation.manage`；
  - 原型 L713/L1010：`state.role==='ops'||'reviewer'` 都能看到"复核"按钮，L1131 只对 auditor/denied 禁用决策区；截图 13 中当前身份是"王工 · 运行运维"，决策按钮可用；
  - 补偿决策按钮只对 auditor 禁用（L1250），没有单独的补偿处置人角色；
  - 截图 01 中运维身份看到"高风险复核 4"角标，违反 IA §3 导航规则 2"角标只显示当前用户可处理的待办"。
- 修复：原型身份增加"补偿处置人""授权管理员""业务负责人（只读本人订阅）"。按 IA §4 收紧 ops 的权限，重新生成截图 01/05/07/13。

**F-P2【重要】复核任务的认领/分派/改派没有设计**
- 证据：wireframe L131/L220 和原型 L527 都显示"复核人 待认领"；interaction-spec L64"不自动认领"，但没有认领、释放、改派动作和规则。订阅 `reviewPolicy.reviewerRole`（`automation-subscription-contract.md` L89）也没有在复核人资格判定里体现。
- 修复：补"认领 / 释放 / 改派（需权限）"动作和并发 409 处理。只有具备该订阅 `reviewerRole` 的人才能认领；SLA 计时起点（创建时还是认领时）要写明。

**F-P3【重要】复核超时/升级没有状态和视图**
- 证据：OQ-33 已决"人工复核后才生效"；E6"超时 → 按策略阻断/告警"；`automation-subscription-contract.md` §9"`onTimeout` 建议 ESCALATE → 过期不生效"，错误码 `REVIEW_SLA_EXCEEDED`。handoff §2.7 有 `EXPIRED`，但 RUN-03 只有"待复核/已通过/已驳回"三个标签（IA L147），没有"已超时/已升级/转会话"。
- 修复：增加"超时/升级"和"转会话"标签，或者使用状态筛选。超时行显示"已过期 · 结果不生效 · 已升级至 X"。OQ-PDRUN-03 可直接采用 Architect 建议（ESCALATE → 过期不生效）后关闭，并与 pd-auto 保持一致。

**F-P4【重要】复核职责分离的对象定义不适用于 Event 任务**
- 证据：IA L150、interaction-spec L77 写"提交人 = 当前用户时禁用"。Event 任务的"提交人"是系统或调度器（样例写"提交人 张三"）。pd-auto 用的是"运行发起人/订阅负责人"。`functional-spec.md` §10 订阅审批要求申请人与审批人分离。
- 修复：职责分离的比较对象明确为"订阅负责人/申请人、手动触发人（若有）、订阅审批人（建议）"，由 SEC Decision 判定，UI 只展示结果和原因码。

**F-P5【重要】补偿只设计了"决策"，缺少执行全过程和关闭条件**
- 证据：
  - `immediate-termination.md` §6.1/§6.2：COMPENSATABLE 要"创建 compensation_task（审批后执行）"，REQUIRES_MANUAL 进"人工补偿队列（SLA/责任人）"，状态为 `PENDING/IN_PROGRESS/DONE/FAILED`，"补偿失败…上限 + 死信"，`sideEffectUnknown` 优先级最高；
  - pd-run 补偿决策只有 `APPROVE/REJECT/MANUAL`（handoff §3、interaction-spec L86），没有责任人分配、SLA、执行进度、DONE 的证据、失败重试/死信、关闭条件（pd-sec P04 有"关闭条件"）；
  - 对 `sideEffectUnknown` 允许"拒绝补偿"是否合理没有说明；
  - 补偿抽屉没有线框，也没有截图。
- 修复：补"补偿任务详情"（可以是 RUN-06 的子区块或独立抽屉）：模式 → 责任人/SLA → 审批 → 执行中 → 完成（附证据）/失败（重试次数、死信）→ 关闭。未知副作用必须先"人工确认是否发生"，再进入补偿分支。补线框和截图。补偿队列归属按 OQ-SEC-07 结论回写。

**F-P6【建议】重试确认缺少线框和截图**；删除 PIN 后（F-B4），需要补一个说明"新 TaskRun、旧运行保留、重试计数口径（OQ-PDRUN-04）、与自动重试的关系"的确认弹窗设计。

**F-P7【建议】终止幂等键与 Architect 口径不一致**
- 证据：interaction-spec L54 / §3 的幂等键是 `runId + reason + safePoint`，handoff 写"异载荷 409"；`immediate-termination.md` §8"重复终止请求返回同一终止记录"，§9"`TERMINATION_ALREADY_REQUESTED`（幂等 **200**）"。如果系统已经因撤权发起终止，人工再发起时应返回同一条记录，而不是因为原因不同被判冲突或新建记录。
- 修复：幂等以 `runId` 当前活跃的终止记录为准，重复请求返回既有 `terminationId`（200）。状态码与 Architect 对齐（interaction-spec L119 写的是 409）。

**F-P8【建议】Lease 状态集合不完整**
- 证据：契约状态机为 ISSUED→ACTIVE→REVOKED/EXPIRED→OFFLINE_HALTED（`resource-manifest-contract.md` §5，pd-deliv C04）；handoff §2.6 包含 ISSUED 和 EXPIRING，但 RUN-07 的标签和指标（wireframe §8）没有 `ISSUED`（"已签发、Ready 未通过、不可用于工具调用"）。`EXPIRING` 是 UI 派生出来的，不是契约状态。
- 修复：补 `ISSUED`，并把"即将到期"标注为派生视图。

**F-P9【建议】`revokedAfterCompletion` / COMPLETED 没有展示位**
- IA §6 规则 3 提到了，但状态矩阵、详情横幅、RUN-05 都没有"完成后撤销"的展示。建议在 RUN-02 已完成态加一条中性提示"完成后发生撤销（不改写结果）"，RUN-05 增加筛选。

**F-P10【建议】FAILED 态出现"终止…"按钮，与状态矩阵规则矛盾**
- wireframe L152 中 FAILED 的头部动作包含"终止…"；ui-state-matrix §6 第 7 条写"终态无终止"。另外 interaction-spec L39 新增的"归档"动作在 IA/线框中没有。建议统一动作集。

**F-P11【建议】示例数据在不同文件之间不一致，影响评审可信度**
- term.0006：wireframe 写 `SUB_STOPPED / system:stop`（L275），截图 16 写 `GRANT_REVOKED / system:grant-revoke`；
- lease.003：wireframe 关联 `run.evt.0086`（L338/L349），截图 19 关联 `run.evt.0085`；
- RUN-06"关联 Lease"：wireframe 写 lease.003，截图 16 写"—"；
- 运行中数量：wireframe 12，截图 5。
- 修复：统一一套演示数据源，并加入原型自检项（同一 ID 在不同页面字段一致）。

**F-P12【建议】终止证据签名用途 `termination-evidence` 不在已定义的用途中**
- handoff L82 和 wireframe L302 使用 `purpose=termination-evidence`。`resource-manifest-contract.md` L46/L60 只定义了 5 类用途（release-manifest/session-manifest/session-lease/tool-grant/ready-evidence），pd-sec OQ-SEC-06 也只画了 5 类。建议标注"待 OQ-42 扩展"，或改为引用 Architect 确认的用途。

**F-P13【建议】SESSION 运行和 EVENT 运行的终止语义没有区分**
- RUN-01 同时展示 SESSION 和 EVENT 行（截图 01），而且都给"终止"按钮。Session 的终止走 `mkt.session.terminate`，有独立的 Session 状态机（`immediate-termination.md` §3.1，含 OFFLINE_HALTED），并与 DLV-07 关联。建议在弹窗和详情里按 mode 分支展示（Session 显示 sessionId 和会话证据链接），handoff 中按 mode 映射不同 API。

**F-P14【建议】高危动作的权限粒度过粗**：终止（含 SP3）、重试、死信处置（含"关闭死信"）共用一个 `run.run.control`（IA §4）。建议 SP3 和关闭死信单独设权限或要求双人确认（与 pd-sec 批量撤销需要二次审批的思路一致）。

### 3.3 做得好的地方（应保留）

- 横向约束成体系："请求 ≠ 生效"（interaction-spec §1）、局部降级、不把失败显示为 0（ui-state-matrix §3.4）、UNKNOWN 不用绿色（hi-fi §1）、禁止手动续租和伪造心跳（interaction-spec §6）。
- 终止弹窗做到了"影响范围 + 原因 + 二次确认 + CAS"四件套，并且由服务端 `termination-preview` 预检（handoff §1），设计成熟。
- 404/403 不泄露对象是否存在、深链统一外部表现（ui-state-matrix §3.5）。
- 交付诚实：NOT RUN 清单完整，原型标注 PROTOTYPE DATA，截图可以复现。

---

## 4. 问题汇总与修订优先级

| ID | 严重度 | 主题 | 修复要点 |
|---|---|---|---|
| F-I2 | 阻断 | 与 pd-auto 的 P18/P19 重复且语义冲突 | Manager 裁定后由 RUN 吸收 AUTO 独有内容，AUTO 改为深链 |
| F-B1 | 阻断 | 派发队列被当成 TaskRun | 队列以 dispatchKey 为主键、标注 AUTO 来源；排队项"取消"而非"终止"；补拒绝/跳过/重复 |
| F-B2 | 阻断 | 复核闸门位置不清，样例违反 PR-31 | Architect 统一口径；修正"BLOCKED_BY_REVIEW 但已发生"；明确是否占槽位/Lease |
| F-B3 | 阻断 | 安全点默认 SP2，与 OQ-30=A 不符，追溯夸大 | 默认 SP1；更正追溯；"人选安全点"列为待决 |
| F-B4 | 阻断 | 重试可选新发布 | 删除 PIN，换版本走订阅修订重审 |
| F-I1 | 重要 | 归属描述过期 | 标为已决，删除"内嵌视图" |
| F-I3 | 重要 | Lease 页与 DELIV C04 重复 | 裁定唯一权威 |
| F-I4 | 重要 | `run.*` 与 `mkt.*` 无映射；复核决策权归属 | handoff 增加映射列；决策权列为冻结前置条件 |
| F-I5 | 重要 | 跨模块入口/出口缺失（SEC wave、P15/P16、FLT、DELIV、D05） | IA §6 增加外部接口表与筛选维度 |
| F-B5 | 重要 | partial 标记与 TERMINATED_PARTIAL 混淆 | 拆开展示，修正 term.0006 |
| F-B6 | 重要 | Event 挂 Grant；人工可选系统原因 | 人工只允许 MANUAL/SAFETY_POLICY；样例重新对齐 |
| F-B7 | 重要 | 缺调度决策、输出投递，"成功"去向不明 | 补区块和视图 |
| F-B8 | 重要 | Event 运行是否有 Lease 无依据 | 向 Architect 确认 |
| F-B9 | 重要 | 转会话执行主体错误 | 投递到 DSH D05，由 Grant 持有人启动 |
| F-B10 | 重要 | 死信语义扩展/混淆 | 独立对象、分来源、"关闭"需确认 |
| F-B11 | 重要 | 追溯 ID 错引（DD-25/28/30/31、OQ-38→46） | 逐条更正 |
| F-P1 | 重要 | 原型权限投影与 IA 不符 | 收紧 ops 权限，补角色，重拍截图 |
| F-P2 | 重要 | 复核认领/分派缺失 | 补动作，按 reviewerRole 判定资格 |
| F-P3 | 重要 | 复核超时/升级无状态 | 补标签，采用 ESCALATE→过期不生效 |
| F-P4 | 重要 | 职责分离对象不适配 Event | 改为订阅负责人/触发人/审批人 |
| F-P5 | 重要 | 补偿缺执行全过程 | 补任务详情、SLA、失败/死信、关闭条件，补线框截图 |
| F-I6 / F-P6～P14 | 建议 | 与既有页关系、重试弹窗、幂等口径、Lease ISSUED、revokedAfterCompletion、FAILED 动作、样例一致性、签名用途、Session/Event 区分、权限粒度 | 见各条 |

修订顺序建议：先由 Manager/Architect 定 F-I2、F-B2、F-I3、F-I4（归属与口径类，属于外部依赖）→ PD 修 F-B1、F-B3～F-B11 → 补 F-P 页面细节并重拍截图 → 再提交 Human 评审点一/二/三。

---

## 5. 文档存在歧义、结论不确定的地方

1. **AWAITING_REVIEW 的位置**：`immediate-termination.md`（运行中）和 `scheduling-and-capacity.md`、`automation-subscription-contract.md`（派发前）互相矛盾，F-B2 的最终修复方向取决于 Architect 的统一结论。
2. **Lease 权威模块**：T4-RUN 包含 Lease 表，但 MKT/DELIV 的 PD 认为 Lease 归 DELIV，Manager §5 没有裁定。Event TaskRun 是否有 Lease 在契约中找不到依据（F-I3、F-B8）。
3. **Action 命名空间**：Manager 把页面归给 RUN，Architect 的 API/Action 仍在 `mkt.*` 下。哪一方需要调整，文件中没有结论（F-I4）。
4. **补偿队列归属**：OQ-SEC-07 仍为 OPEN（F-P5、F-I5）。
5. **人工终止是否允许选安全点**：Architect 契约没有定义终止请求的入参。评审认为这是产品侧新增能力，但不能排除阶段三 API 规格会采纳（F-B3）。
6. **OQ 编号冲突**：`immediate-termination.md` §11 中 OQ-43 指"终止宽限"，而权威 OQ-43 是"装载超时"（`open-questions.md` §5.5），grace 10s / deadline 30s 的决策状态因此不明。OQ-38 / OQ-46 的重编号也会影响 pd-run 的引用。
7. **DEAD_LETTER 是否为 TaskRun 状态**：RUN-EXT-01（`run.md` §2）没有列出，handoff 自行加入，有待 Architect 确认（F-B10）。
8. **无法核实的外部引用**：pd-run 引用的 `详细方案设计 v3.2 §6`、`console/src/RuntimePages.tsx`、`governance/src/fleet-v1.ts` L455–466、`lease-v1.ts` 不在评审包内。"既有 11 状态""现有 Task/TaskRun 页"等事实只能沿用 pd-run 和 Architect 文件的转述，没有独立核实。
9. **"成功"标签**：系统 IA P18 包含"成功"，pd-run 有意不设（OQ-PDRUN-07，属于体验决策）。评审只要求给出明确去向，是否设标签由 Human 决定。
