# RUN 评审方回复：对《需拍板清单》（A–G）的逐项意见

- 回复人：RUN（pd-run）评审
- 日期：2026-11-12
- 依据：本人评审报告 [pd-run-design-review.md](../pd-run/pd-run-design-review.md)（下称"评审"），以及 `architect/`、`open-questions.md`、`OQ-closure-and-parallel-plan.md`、`decision-log.md`、`functional-spec.md`、`business-flow.md`、`pd-baseline-summary.md`、`T4-task-orders.md`
- 结论分四档：**同意** / **同意（附修正）** / **不同意** / **无意见**（与 RUN 无关）

---

## 0. 问题数口径更正

清单中 RUN 一行写的是"**6 阻断**（F-I2/F-B1/F-B2/F-B3/F-B4）｜阻断 5 + 重要 13"。

- 括号里只列了 5 个编号，"6 阻断"与它们自相矛盾；
- 评审 §0 / §4 的实际口径为 **阻断 5（F-I2、F-B1、F-B2、F-B3、F-B4）/ 重要 16 / 建议 10**。重要项是 F-I1、F-I3、F-I4、F-I5、F-B5～F-B11、F-P1～F-P5，共 16 项，不是 13 项。

**建议汇总表改为："有条件通过，需修订 ｜ 阻断 5 / 重要 16 / 建议 10"。**

---

## A. 页面归属

| # | 结论 | 理由与证据 | 若采纳，pd-run 需改什么（解决的评审项） |
|---|---|---|---|
| A1 | 无意见 | MKT 与 SEC 之间的归属，与 RUN 无直接接口。 | — |
| A2 | 无意见（附一条接口要求） | 订阅页的权威不影响 RUN。RUN 只要求订阅页提供带参深链：`/runtime/runs?sourceType=SUBSCRIPTION&sourceId=…`、`/runtime/terminations?sourceId=…`。 | IA §6 增加外部入口表（F-I5） |
| A3 | 无意见 | RUN 本来就只从 RUN-02 跳转到审计（IA §6"只读跳转"），P14 由谁实现不影响 RUN。 | 把审计深链目标改为 SEC 页面 |
| A4 | **同意（附修正）** | AUTO 保留「调度队列/调度器健康」，正好是派发层对象的权威落点。依据：`scheduling-and-capacity.md` §2"去重发生在建 Task 之前"，§3 派发状态 `QUEUED…REJECTED/SKIPPED/DUPLICATE/CANCELLED`。**修正：** 执行池的定义与配置归 FLT（`OQ-closure` §7 D1），AUTO 的调度队列页不得重复建池页。 | RUN-01 的"队列"标签改为只读摘要 + 深链到 AUTO 调度队列；排队项的主键、动作都不在 RUN（与 G3 合起来解决 **F-B1**） |
| A5 | **同意（附修正）** | 页面放在 DELIV 合理：SessionLease 本身属于会话交付契约（`resource-manifest-contract.md` §5、DD-28/DD-29），DELIV 已有 DLV-C04。但有三处冲突必须一并处理：<br>① `pd-baseline-summary.md` §2 L26 写的是"P18/P19/终止/**Lease** → RUN"；<br>② `T4-task-orders.md` T4-RUN 的清单包含"**Lease 表与 API**"，验收 AC-3 是"Lease 到期 fail-closed"；<br>③ Event TaskRun 是否有 Lease，契约中找不到依据（评审 F-B8）。 | 采纳时需要同步：<br>(a) 修改 baseline-summary §2，并在 T4-RUN 与 T4-DELIV 之间写清 Lease 的数据/API 主责与页面主责，避免 AC-3 无人负责；<br>(b) RUN 删除 RUN-07/08，只在 RUN-02 保留 Lease 只读摘要并深链 DLV-C04；<br>(c) DLV-C04 要把"关联终止"深链到 RUN-06（原 RUN-08 的 L174 职责）；<br>(d) 由 Architect 回答 Event 运行有没有 Lease，结论前 RUN-01 的 Lease 列标"仅 Session/待定"。<br>解决 **F-I3**、**F-P8**（转交 DELIV）；F-B8 仍待决 |
| A6 | **同意（附修正）** | 已有决定：`OQ-closure` §5 OQ-PDRUN-01、`pd-baseline-summary.md` §2。**修正：** "AUTO 改深链"之外，必须写明 RUN 要吸收 AUTO-P06～P09 中 RUN 目前没有的内容：<br>① 调度决策解释（候选/过滤原因/评分/容量快照；`scheduling-and-capacity.md` L138 写明"供 P18"）；<br>② 输出投递状态（`automation-subscription-contract.md` §6/§9）；<br>③ 复核超时 `ESCALATE → 过期不生效`（同上 §9 L275）。<br>否则 AUTO 删页后这些内容就没有地方展示。上游 `module-parallel-launch.md` L48/L50 中 RUN 和 AUTO 都负责"复核"，也应改成：AUTO 管复核**策略**，RUN 管复核**任务**。 | IA §1.1 标为已决，删除"可内嵌本设计的视图"(L37)；RUN-02 增加"调度决策""输出与投递"区块；RUN-03 增加超时/升级视图。解决 **F-I1、F-I2**，部分解决 **F-B7、F-P3** |

**A 组结论：** A4、A5、A6 的方向都对，但都是"附修正"。A5 推荐与现有基线和 T4-RUN 冲突，必须连同 baseline-summary 和 Task Order 一起改，并补上 Event-Lease 的答案；A6 必须列出 RUN 吸收 AUTO 内容的清单。

---

## B. Session 申请入口

| # | 结论 | 理由与证据 | pd-run 需改什么 |
|---|---|---|---|
| B1 | 无意见 | 申请入口在 MKT/SEC/DSH，与 RUN 无关。符合 `business-flow.md` §10.2 S2"业务用户/DSH 申请"。 | — |
| B2 | **同意** | 绑定单一岗位后，Session 运行的来源就是唯一的 `grantId`，和 `immediate-termination.md` §2 的"组织岗位停用 → 命中岗位的 Grant → 该 Grant 下所有 Session"一一对应，终止目标可以精确计算。 | RUN-02 的来源显示 `grantId + 组织岗位`；RUN-05 支持按 grantId 筛选（F-I5）。顺带让 **F-B6** 的"Session↔Grant"对齐有了依据 |

**B 组结论：** B1 无意见，B2 同意。

---

## C. 状态模型

| # | 结论 | 理由与证据 | pd-run 需改什么 |
|---|---|---|---|
| C1 | 无意见（附一条要求） | `contract-rework` / `effectiveState` 不在评审包里，无法核对。RUN 只要求：Task 创建和派发以来源的"已生效"状态为准；撤权、停用触发终止时，以 effectiveState 变化作为触发源（`immediate-termination.md` §2）。 | RUN-02 的来源只读字段改为显示 effectiveState |
| C2 | **同意（附修正）** | 方向符合 M-06、OQ-33(A)"人工复核后才生效"。但必须同时满足 **PR-31"未复核通过不得产生外部副作用"**，所以"结果生效前复核"只能落成：**PEP 在第一次有外部副作用的工具调用或输出投递处阻断，进入 `AWAITING_REVIEW`；通过后再执行被阻断的调用或投递**。这与 `immediate-termination.md` §3.2 的 `RUNNING → AWAITING_REVIEW`、`run.md` §4 RUN-5"复核通过后转 RUNNING"一致。"不加执行前闸门"意味着要修改两份契约："`scheduling-and-capacity.md` §2 L46"和"`automation-subscription-contract.md` L232"都写着"创建即 AWAITING_REVIEW"。此外还缺一项决定：复核期间是否释放执行槽位和 Lease（`run.md` §6 列为待决，`scheduling-and-capacity.md` §10 建议不占）。 | 修正所有样例：处于 `BLOCKED_BY_REVIEW` 的调用，副作用必须是"未发生"（截图 13、wireframe L245）。IA §6 规则 1 改为"APPROVED → RUNNING（执行被阻断的调用）/ 输出投递"。按占槽结论决定 RUN-02 待复核态是否显示 Lease 倒计时。复核详情要区分"拟执行的写入（待批）"和"已完成的只读步骤"。解决 **F-B2**（需 Architect 同步改上述两份契约） |
| C3 | **同意（附修正）** | pd-run 已经按 `TERMINATION_REQUESTED → TERMINATING → TERMINATED*` 设计（interaction-spec §3）。**修正：** 采纳"完整状态链"时要按契约区分清楚：<br>① `TERMINATED` = 到达安全点；`TERMINATED_PARTIAL` = grace 超时（§3.2）；"部分完成"是 `isPartial` 标记（§5），不是状态；<br>② `TERMINATED_UNCERTAIN` 在 §3 字段和 §10 失败矩阵里有，但没画进 §3.2 的 TaskRun 状态图，需要 Architect 补上；<br>③ grace / deadline 的取值属于编号冲突的 OQ-43，见 §H.2。 | 修正 term.0006（到达安全点后就不应再变成 PARTIAL）；状态 pill 与 `isPartial` 分开展示。解决 **F-B5** |

**C 组结论：** C2、C3 方向同意，但 C2 必须表述为"副作用/生效前由 PEP 阻断"，并同步修改调度和订阅两份契约中"创建即 AWAITING_REVIEW"的写法；C3 必须补上 partial 与 UNCERTAIN 的契约口径。

---

## D. 终止/撤权语义

| # | 结论 | 理由与证据 | pd-run 需改什么 |
|---|---|---|---|
| D1 | **同意** | Human 已批准 OQ-30 = A"当前工具调用完成后停止新调用"（`open-questions.md` §5.4、`OQ-closure` §2 #3），对应 SP1。 | 默认值从 SP2 改为 SP1；追溯中的"SP0～SP3 Human 已确认"改为"OQ-30=A（SP1）"。解决 **F-B3**（默认值部分） |
| D2 | **同意（附修正）** | Architect 契约没有定义"人在终止请求里选安全点"：`immediate-termination.md` §4.2 由 ToolRegistry 的 `terminationPolicy` 决定，并在 DSH 本地判定，所以一期固定 SP1 合理。**修正：**<br>① 如果某工具声明的 `terminationPolicy` 下限高于 SP1，按工具声明执行，UI 只读显示"本次实际安全点"；<br>② SP3 不再是人工选项，只在 grace 超时后由系统处置，结果标 `TERMINATED_UNCERTAIN`（§4.2、§10）；<br>③ 人工终止的原因限定为 `MANUAL`（以及 SEC 定义的 `SAFETY_POLICY`），系统原因不能由人选，否则 Grant 仍有效、记录却说已撤销（评审 F-B6）。 | 终止弹窗删除安全点单选和 SP3 勾选，改为只读显示"安全点：SP1（或工具声明值）"。原因下拉只留 MANUAL/SAFETY_POLICY。幂等键去掉 `safePoint`/`reason`，改为"同一 runId 只有一条活跃终止记录"（F-P7）。同步更新 IA §5、interaction-spec、ui-state-matrix §6 规则 3、原型自检项、截图 11；关闭 OQ-PDRUN-09。解决 **F-B3**（选择部分）、**F-B6**（原因部分）、**F-P7**、**F-P14**（SP3 权限问题随之消失） |
| D3 | **不同意（建议改为：不自动拒绝，但终止运行、复核任务作废）** | 已确认的规则要求停用后运行中任务立即终止：<br>· M-07（CONFIRMED）"停用：运行中任务立即终止"；<br>· `automation-subscription-contract.md` AS-INV-07 和 §4 L196/L208"STOPPED/EXPIRED：新任务拒绝 + 运行中立即终止"；<br>· `immediate-termination.md` §2"订阅停用 → 该订阅下运行中 Event 任务 → 立即终止"。<br>按 C2 的模型，`AWAITING_REVIEW` 是非终态，仍然持有被阻断的副作用调用。"暂停待复核"意味着订阅停用后，复核人通过一下，副作用就会生效，这与 M-07 和 `MKT_SUBSCRIPTION_INACTIVE`（functional-spec §11）冲突。"不自动拒绝"这一半我同意：不应伪造一个复核人的 REJECTED 决定。<br>另外，**PAUSED 与 STOPPED 要分开处理**：PAUSED 只是"不再新建 Task"（§4 L207），复核可以继续。 | 推荐规则：<br>· STOPPED/EXPIRED/撤销时，`AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATED`（被阻断的副作用从未执行，`isPartial` 按实际计）；<br>· 复核任务置为 `EXPIRED/CANCELLED`，原因"来源已停用，结果不生效"，不记为复核人驳回，待复核结果保留为证据；<br>· PAUSED 时复核继续，通过后照常生效。<br>如果 Human 坚持"暂停待复核"，需要先修改已确认的 M-07 / AS-INV-07。pd-run 要在 handoff §2.7 的 ReviewTask 状态中增加"来源失效作废"，RUN-03 增加对应视图（与 **F-P3** 一起做） |

**D 组结论：** D1 同意，D2 附修正后同意，两者合起来关闭 F-B3、F-P7，并解决 F-B6 的一部分。D3 推荐与已确认的 M-07 / AS-INV-07 冲突，建议按上面的规则修正后再拍板。

---

## E. 版本/升级

| # | 结论 | 理由与证据 | pd-run 需改什么 |
|---|---|---|---|
| E1 | **同意** | 与 `immediate-termination.md` §2 一致："Listing 下架 → **不自动终止**已签发授权；可人工撤销"。 | RUN-05 的触发源枚举中不出现"下架"；下架不会产生终止记录 |
| E2 | **同意（附 RUN 侧要求）** | 符合 AS-INV-03（改参数 = 新 revision 重审）和 PR-33。RUN 侧要求：TaskRun 冻结的是派发那一刻**已生效**的 revision 对应的 Release/Artifact（`scheduling-and-capacity.md` §2"冻结版本"）。 | RUN-02 固定事实里增加 `subscriptionRevision`；重试不得提供 PIN 选项（**F-B4**，见 G3） |

**E 组结论：** 同意。E2 与 F-B4 的修复方向一致。

---

## F. DSH 门禁/会话入口

| # | 结论 | 理由与证据 | pd-run 需改什么 |
|---|---|---|---|
| F1 | 无意见 | 属于 MKT/DSH 门禁，与 RUN 无关。 | — |
| F2 | **同意（附修正）** | `POST /sessions` 属于 DELIV 契约（`session-resource-delivery.md` §5 步骤 2），合理。但 `Task(mode=SESSION)` 是 RUN 域对象（MKT-F19"创建 Task(mode=SESSION) + Session"；`run.md` §1 `task.session_id`、RUN-EXT-02；pd-mkt handoff L127"TASK_START_ACCEPTED（RUN 域）"）。必须写明：`/sessions` 在同一幂等键下由谁、何时创建或绑定 Task/TaskRun，否则 Session 运行不会出现在 RUN-01，撤权终止也找不到 TaskRun。 | handoff 增加 Session 运行的创建来源说明（DELIV 调 RUN，或 RUN 消费事件），RUN-02 展示 `sessionId` 并深链 DELIV P22。与 **F-P13**、**F-I5** 一起做 |

**F 组结论：** F1 无意见；F2 同意，但需补上"会话创建 ↔ RUN Task 绑定"的契约。

---

## G. 其他产品决策

| # | 结论 | 理由与证据 | pd-run 需改什么 |
|---|---|---|---|
| G1 | 同意 | RUN 不受影响。一期职责分离的比较对象里就不会有"手动触发人"。 | 职责分离定义中去掉手动触发人（F-P4） |
| G2 | 无意见 | 优先级准入属于 AUTO 调度。 | — |
| G3 | **同意（附修正）** | 符合契约：派发状态 `CANCELLED` 在派发层（`scheduling-and-capacity.md` §3、§7"订阅停止 → CANCELLED（排队）"）；重试"新 TaskRun、新幂等键"和死信"人工重放（授权 + 审计）"都在调度契约 §9；暂停时 `CANCEL_QUEUED` 在 `automation-subscription-contract.md` §4 L207。**修正：**<br>① 只适用于 Event 线；Session 运行失败后由用户在 DSH 重新开会话，没有"重试"；<br>② **补偿死信不在 G3 范围内**：补偿失败后的上限和死信属于终止补偿流程（`immediate-termination.md` §6.2），归属跟 OQ-SEC-07 走，不归 AUTO；<br>③ AUTO 的重试同样不得提供 PIN（PR-33）；<br>④ "关闭死信"契约里没有，AUTO 如果要做，需要另行确认。 | 见下文"排队与 TaskRun 专题"。解决 **F-B1**（动作部分）、**F-B10**（运行死信部分）、**F-P6**（重试弹窗移到 AUTO），**F-B4** 转为对 AUTO 的约束 |
| G4 | 无意见（附一条提醒） | 值班人选与 RUN 无关。提醒：RUN 的终止和补偿权限仍需与 AUTO 值班角色分开定义（评审 F-P1、F-P14）。 | 原型补全身份角色（F-P1） |
| G5 | **同意** | "业务负责人字段"正是复核职责分离需要的比较对象（评审 F-P4）。订阅合同已有 `reviewPolicy.reviewerRole`（`automation-subscription-contract.md` L89），可以一起用于复核人资格判定（F-P2）。 | 职责分离 = 订阅业务负责人/申请人（加订阅审批人，待 SEC 定）；认领资格 = reviewerRole。解决 **F-P4**，为 **F-P2** 提供依据 |
| G6 | **同意（附修正）** | 不设"成功"标签可以，但系统 IA §10.2 写的是 P18 包含"成功"，需要同步改系统 IA。状态筛选必须能选到 `COMPLETED`，并区分"已生效/已投递"和"投递失败"（`automation-subscription-contract.md` §6），否则复核通过后的"结果生效"（business-flow E6）在 RUN 里看不到。 | RUN-01 状态筛选加入 COMPLETED 和输出状态；关闭 OQ-PDRUN-07。部分解决 **F-B7**（调度决策区块仍要按 A6 补） |

**G 组结论：** G3、G5、G6 同意，但 G3 必须排除补偿死信和 Session，并禁止 PIN；G6 需要同步修改系统 IA。其余无意见。

---

## 排队与 TaskRun 专题：G3 能否解决 F-B1？

**能解决一半。** G3 把"取消排队、重试、死信重放"这三个**动作**移给 AUTO，但 F-B1 的根本问题是**对象**：排队项是 dispatchKey，Task 还没有创建（`scheduling-and-capacity.md` §2）。G3 加上 A4（AUTO 保留调度队列页）以后，RUN 侧还需要做到：

1. **RUN 不再把排队项当 TaskRun 列出**：
   - handoff §4 状态机删除 TaskRun 的 `QUEUED`；
   - 删除 `QUEUED → TERMINATION_REQUESTED`；
   - 原型 L1017 不再对 QUEUED 打开终止弹窗；
   - wireframe L336 排队运行持有 lease.002 的样例要删掉。
2. **RUN 仍然展示的内容**：
   - (a) RUN-01 顶部的"无容量/排队"告警和计数，标注"来源：AUTO 派发投影"，深链到 AUTO 调度队列，这样 PR-29 的"不静默丢弃"仍能在 RUN 看见；
   - (b) 有了 TaskRun 之后的全部执行事实：`DISPATCHING → RUNNING → AWAITING_REVIEW → COMPLETED/FAILED/TERMINATION_*`；
   - (c) FAILED 运行的失败事实和重试次数（只读，来自 AUTO），以及"在 AUTO 重试/查看死信"的深链；
   - (d) 终止仍由 RUN 负责，但只针对已经有 TaskRun 的状态（DISPATCHING 及之后，以 Architect 的合法流转表为准）。
3. **RUN 不再提供的内容**：
   - 排队项的"终止/取消"；
   - 运行失败的"重试"按钮和重试确认弹窗；
   - 运行死信处置抽屉（原截图 26）。
   - 补偿死信不在此列，按 OQ-SEC-07 定。
4. **派发结果的可见性**："为什么没跑"（REJECTED / SKIPPED / DUPLICATE）由 AUTO 调度队列页展示，RUN 只给深链，不再重复。

---

## H. 关于"可直接处理"三项的风险提示

### H.1 Action 命名空间统一（`run.*` 与 `mkt.*`）：**有风险，不建议当作纯命名调整处理**
- 这不只是改名，背后有一个**对象归属问题**：`run.md` §1 写的是"复核决策来自 MKT `review_task` + SEC 审批；RUN 只承接状态与证据"，而 pd-run 设计了 `POST /reviews/{id}/decide`。决策对象归 RUN 还是 MKT，是架构决定（评审 F-I4）。
- Action 注册属于 C-01 门禁："新增 `mkt.automation.*`/`mkt.session.*`… SEC 注册"（`run.md` §3）。pd-sec 已经在用 `mkt.session.terminate`、`mkt.revocation.*`（`pd-sec/01-page-inventory-and-ia.md` L41）。改名会波及 SEC 注册表、T4-CGATE 和其他 PD 的交付。
- **建议：** 由 Architect 和 SEC 先确认三个对象的权威（ReviewTask、TerminationRecord、Compensation），再按"每对象一个权威"命名，并在 handoff 中保留新旧对照表。

### H.2 OQ 编号冲突：**有风险，重编号不等于决策**
- `immediate-termination.md` §11 有三个编号和权威口径冲突：OQ-37 写的是"执行器协作取消"，OQ-38 写的是"高风险离线"，OQ-43 写的是"终止宽限 10s / 证据 deadline 30s"。按 `open-questions.md` §5.5，这三个编号分别是本地工具范围、本地工具参数约束、装载超时（Architect 文档 L571/L573 等）。
- OQ-43 本身也矛盾：§5.3 由 Manager 标为 RESOLVED（装载超时），§6.2 又是 OPEN（Major）。
- **grace / deadline 的取值决定了 TERMINATED_PARTIAL 和 TERMINATED_UNCERTAIN 的判定**，但目前没有任何有效编号和决策记录。重编号时必须新开 OQ，交 Human 决定。
- Human 在 `OQ-closure` §2 批准的"OQ-37 Session 执行位置""OQ-38 离线与终止"用的是旧编号（应为 OQ-45、OQ-46）。重编号时要同时更新批准记录，否则已批准的决定会挂到错误的主题上。

### H.3 追溯 ID、错误码、截图矛盾退回 PD：**同意，但有两项不是"数据错误"**
- F-B6（Event 运行挂到 Grant 名下、人工可选系统原因）和 F-B5（partial 语义）属于**语义规则**，需要按本文 D2、C3 的结论修正，不能只改截图数据；
- F-B11 的追溯修正应以 §H.2 新编号定稿为前提，避免改两次。

---

## I. RUN 总体立场

1. **建议直接拍板（同意或附修正）**：A4、A6、C2、C3、D1、D2、E1、E2、G3、G5、G6。合起来可以关闭全部 5 个阻断项：F-I2（A6）、F-B1（G3 + A4）、F-B2（C2，需 Architect 同步改契约）、F-B3（D1 + D2）、F-B4（E2 + G3 禁 PIN）。还可以关闭 F-I1、F-B5、F-P4、F-P6、F-P7 等。
2. **需要修正后再拍板**：A5 与 `pd-baseline-summary` §2 和 T4-RUN 的"Lease 表与 API"冲突，需同时改 Task Order 并回答 Event-Lease 问题；**D3 推荐与已确认的 M-07 / AS-INV-07 冲突，RUN 不同意**，建议改为"不自动拒绝，但终止运行、复核任务作废；PAUSED 时复核继续"。
3. **"可直接处理"中的命名空间统一和 OQ 编号**都牵涉对象归属和 Human 决策记录，建议先交 Architect 和 SEC 确认，不要当作纯编辑工作；终止 grace/deadline 需要新开 OQ 交 Human。
4. 以上决定落地后，pd-run 预计剩余：重要项 F-I4、F-I5、F-B7（调度决策/投递区块）、F-B8、F-B9、F-P1、F-P2、F-P3、F-P5，以及若干建议项，都可以在一轮 PD 修订中完成。届时 RUN 可以改判为"通过（待 Human 冻结）"。
