# RUN 模块 Information Architecture — 运行监控 / 高风险复核 / 终止 / Lease（T4-RUN）

- 文档状态：`DRAFT`（PD 交付；**设计基线未经 Human 冻结，不构成实施授权**）
- 模块：RUN（任务与运行证据），Task Order [T4-RUN](../../../approved/T4-RUN/task-order.md)
- 上游：[immediate-termination.md](../architect/immediate-termination.md)、[run 板块影响方案](../architect/module-impact-plans/run.md)、[详细方案设计 v3.2 §6 P15～P22](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md)、[设计协作规范 §4 阶段二](../../../../docs/collaboration/06-DESIGN-COLLABORATION.md)
- 一致性基线：复用现有控制台三层结构（全局导航 + 工作区二级导航 + 顶栏）与 [console/src/App.css](../../../../console/src/App.css) 设计 token；复用 [RuntimePages.tsx](../../../../console/src/components/platform/RuntimePages.tsx) 的 Task/TaskRun 既有视图结构。
- 同目录交付：[Wireframe](./wireframe.md)、[Interaction Spec](./interaction-spec.md)、[UI State Matrix](./ui-state-matrix.md)、[High-fidelity UI](./high-fidelity-ui.md)、[Design Handoff](./design-handoff.md)、[可交互原型](./prototype/index.html)、截图证据 `assets/`、[交付索引](./README.md)。

> **权威声明**：本文件中的页面、字段、API、Action 均为**产品侧建议**，不是已批准契约；状态机与终止语义以 Architect 契约为准，UI 只做投影。未决项见 [README §5](./README.md)。

## 1. 在控制台中的位置

RUN 是**执行事实权威**（TaskRun / Lease / 证据 / 终止 / 复核状态），不是 Marketplace 或调度器的从属页面。页面放入现有一级工作区「运行中心」：

```text
全局导航
├── 总览
├── 资产中心
├── 知识与上下文
├── 任务、岗位与发布
├── Agent 市场
├── 运行中心                      ← 本设计所在工作区
│   ├── Node 与实例               （既有，不在本设计范围）
│   ├── 岗位 Assignment           （既有，不在本设计范围）
│   ├── 运行监控（P18）           ← 新增 RUN-01
│   ├── 高风险复核（P19）         ← 新增 RUN-03 / RUN-04
│   ├── 终止与补偿                ← 新增 RUN-05 / RUN-06
│   ├── DELIV：Lease（DLV-C04）   ← 相关入口（RUN-07/08 已 SUPERSEDED，不在 RUN 导航）
│   └── 运行台账                  （既有，本设计只在详情页给出入口）
└── 评估与运营
```

### 1.1 归属与集成决策（四方的调和结论，2026-11-12）

| 来源 | 决策 | 本设计处置 | 状态 |
|---|---|---|---|
| A6 / F-I2 | **P18 运行监控、P19 复核队列归 RUN**；AUTO 改深链，不再建第二套 P18/P19 | 页面放「运行中心」；Agent 市场 / 订阅页只放带参深链（`/runtime/runs?sourceType=SUBSCRIPTION&sourceId=…`），不内嵌第二套视图 | **已决（ADOPTED）** |
| A6 补充 | RUN 接收 AUTO 的 **调度决策卡（dispatchDecision）**、**输出投递状态**、**复核 SLA 超时 ESCALATE** | RUN-02 增加「调度决策」「输出与投递」区块；RUN-03 增加「SLA 超时升级」视图；AUTO 只保留调度队列/健康与 G3 操作入口 | **已实现于本包** |
| A4 / G3 / F-B1 | AUTO 保留**派发队列**（dispatchKey，含 `QUEUED/DISPATCHING/DISPATCHED/REJECTED/SKIPPED/DUPLICATE/CANCELLED`）；取消排队、重试、死信重放归 AUTO | RUN-01「派发队列（AUTO）」为**只读投影**，主键 dispatchKey，不提供终止/取消/重试动作；RUN-02 失败行只读 + 深链 AUTO | **已实现于本包** |
| C3 / F-B5 | 终止链 `TERMINATION_REQUESTED → TERMINATING → TERMINATED / TERMINATED_UNCERTAIN`；**partial 是 `isPartial` 标记不是状态**；派发层用 `CANCELLED` | RUN-05/06 把状态 pill 与 `isPartial` 标签分开展示；**grace 超时 → 自动 SP3 → `TERMINATED_UNCERTAIN`**（不再有 PARTIAL 终态） | **已实现于本包** |
| D2 / F-B3 / F-B6 | 人工终止**不提供安全点选择**；实际 = `max(SP1, 工具声明级别)`；超 grace 自动 SP3 + `TERMINATED_UNCERTAIN`；人工原因只允许 `MANUAL` / `SAFETY_POLICY` | 终止弹窗删除 SP0～SP3 单选与 SP3 勾选，改为只读显示实际安全点；原因下拉仅 2 项；系统触发原因只读 | **已实现于本包**；关闭 OQ-PDRUN-09 |
| C2 / F-B2 / H-13 | **一期只做「结果投递闸门」**：任务执行完成、输出投递前 PDP 判定高危 → `AWAITING_REVIEW`；复核期间不投递任何结果；通过后按 payloadHash 投递；**一期不做工具调用前复核**（二期独立立项，先实测会话续接） | RUN-02/03/04 文案改为“执行已完成、结果未投递”；显示 `ReviewHold` 与“已释放执行槽位”；不声称“复核前无外部副作用” | **已按 H-13 修订**；工具调用闸门=二期 |
| H-1 / ReviewHold | 复核期间释放执行槽位与 Lease（H-1=A），建立 `ReviewHold`；释放后可重新调度 | RUN-03/04 显示“执行槽位已释放 / ReviewHold”；RUN-02 状态横幅注明 | **已实现于本包** |
| H-12 / D-1 | 每任务一个独立 DSH 进程；取消 SP1 `ctx.tools.guard` 停止标志 / SP2 `shutdown`（实测立即中断）/ SP3 `taskkill /T /F`（实测整树）；超 10s grace 自动升 SP3 → `TERMINATED_UNCERTAIN` | RUN-02/05/06 终止文案按实测校准；不提供暂停 | **实测已过（T-1～T-4）**；实现卡另列 |
| A5 / P4 | Lease **数据/API/页面**权威归 DELIV（DLV-C04）；RUN 只在运行详情展示只读摘要；**Event TaskRun 无 SessionLease（P4 已定）** | RUN-07/08 标 `SUPERSEDED`；RUN-02 保留 Session Lease 只读摘要，Event 显示"—（Event 无 SessionLease）" | **已按 P4 落地** |
| RUN-R2（二轮校验） | TaskRun 状态收敛到 **P3 的 8 态**；`DISPATCHING` 是派发层投影、`ARCHIVED` 是归档投影，均不是 TaskRun 状态；复核驳回 → `TERMINATED(REVIEW_REJECTED)` | IA/状态矩阵/原型状态集统一为 8 态；示例数据删除 REJECTED TaskRun | **已实现于本包** |
| RUN-R4（二轮校验） | ReviewTask 增加 `CANCELLED`；`TO_SESSION` 是决策结果、不是状态 | 复核队列增加"已取消"标签；取消由订阅停用触发；TO_SESSION 记为 decision | **已实现于本包** |
| RUN-R5（二轮校验，P5 方案 A） | Action 收敛：复核 `mkt.automation.review`；终止 `mkt.session.terminate` / `mkt.automation.terminate`；补偿读 `run.compensation.read` + 处置 `sec.compensation.approve`；补 `POST /internal/run/tasks:bind` | Action 表/权限表/handoff 按 P5 更新 | **提案，`PROPOSED_NOT_REGISTERED`** |
| F-I1 | 归属描述过期 | 本节改为已决；README OQ-PDRUN-01 关闭 | **已修正** |

> 说明：RUN 页面只展示 RUN 权威事实（TaskRun / 终止 / 复核 / 证据 / Lease 摘要）；订阅/授权/Grant 详情由 MKT/SEC 承载，派发队列与重试/死信重放由 AUTO 承载。RUN 以 `sourceType + sourceId` 与 `dispatchKey` 只读引用并给出深链。

## 2. 页面清单与路由（建议）

| 页面 ID | 页面名 | 建议路由 | 类型 | 主要角色 | 核心内容 | 必要性 |
|---|---|---|---|---|---|---|
| RUN-01 | 运行监控（P18） | `/runtime/runs` | 列表 + 标签页 | 运行运维、审计员（只读） | 运行中 / 待复核 / 失败与死信（只读）/ 终止中 / 已终止 / **派发队列（AUTO 只读投影）**；状态筛选含 COMPLETED 与输出投递状态；不设"成功"标签 | P0 |
| RUN-02 | TaskRun 详情 | `/runtime/runs/:runId` | 详情 + 动作 | 运行运维、审计员（只读） | 固定执行事实、状态时间线、工具与副作用、**调度决策**、**输出与投递**、证据、复核、终止、Lease 摘要/深链 | P0 |
| — | 终止确认弹窗（RUN-02 内） | 无独立路由 | 模态 | 有 `mkt.session.terminate / mkt.automation.terminate` 的角色 | 原因（仅 MANUAL/SAFETY_POLICY）、**只读实际安全点**、影响范围、幂等/CAS；无安全点选择 | P0 |
| RUN-03 | 高风险复核队列（P19） | `/runtime/reviews` | 队列 | 复核人（`mkt.automation.review`） | 待复核、风险原因、待投递结果（未投递）、SLA、复核人、**SLA 超时升级（ESCALATE）** | P0 |
| RUN-04 | 复核详情 | `/runtime/reviews/:reviewId` | 详情 + 决策 | 复核人、审计员（只读） | 风险与证据、PDP 命中规则、**已完成的执行步骤与结果**、**待投递输出（未投递）**、`ReviewHold`/已释放槽位、通过并投递/驳回/转会话、职责分离、超时升级 | P0 |
| RUN-05 | 终止与补偿列表 | `/runtime/terminations` | 列表 + 标签页 | 运行运维、补偿处置人、审计员 | 终止中 / 已终止 / 部分完成（isPartial 标记）/ UNCERTAIN / 补偿待处置；安全点、isPartial、副作用补偿 | P0 |
| RUN-06 | 终止证据详情 | `/runtime/terminations/:terminationId` | 详情 | 运行运维、审计员、补偿处置人 | 完整终止链、实际安全点、isPartial 标记、副作用清单与补偿、证据签名 | P0 |
| RUN-07/08 | Lease 状态 / 详情 | — | **SUPERSEDED** | — | 页面/数据/API 权威归 DELIV DLV-C04；RUN 只在 RUN-02 展示 Session Lease 只读摘要 | 删除（A5/P4） |
| — | 页面状态：空 / 加载 / 错误 / 无权限 / 冲突 / stale / UNKNOWN | 各页内状态 | 状态视图 | 全部 | 见 [ui-state-matrix](./ui-state-matrix.md) | P0 |
| — | 统一 404 / 403 | 任意 `/runtime/*` | 状态页 | 全部 | 不泄露对象是否存在 | P0 |

> **TaskRun 8 态（P3）**：`RUNNING / AWAITING_REVIEW / TERMINATION_REQUESTED / TERMINATING / TERMINATED / TERMINATED_UNCERTAIN / COMPLETED / FAILED`。`DISPATCHING` 是派发层投影（不是 TaskRun 状态）；`ARCHIVED` 是管理归档投影；`REJECTED` 不是 TaskRun 状态——复核驳回记为 `TERMINATED(reviewDecision=REVIEW_REJECTED)`；`TO_SESSION` 是 ReviewTask 决策结果，不是状态。

> 路由只用于信息架构与原型导航，不代表实施必须新增前端路由库；可映射到 `PlatformView` 枚举。

## 3. 页面层级与导航关系

```mermaid
flowchart TD
  R[运行中心] --> M[RUN-01 运行监控 P18]
  R --> Q[RUN-03 高风险复核 P19]
  R --> T[RUN-05 终止与补偿]

  M -->|打开运行| D[RUN-02 TaskRun 详情]
  D -->|终止| X[终止确认弹窗]
  X -->|提交| D2[RUN-02 终止中/已终止/UNCERTAIN]
  D2 -->|查看终止证据| TE[RUN-06 终止证据详情]
  D -->|待复核| RD[RUN-04 复核详情]
  Q -->|打开复核| RD
  RD -->|决策| Q
  D -->|Session Lease 只读摘要| LD[DELIV DLV-C04（SUPERSEDED）]
  T -->|打开记录| TE
  TE -->|补偿处置| CM[补偿：run.compensation.read + sec.compensation.approve]
  M -->|派发队列/重试/死信| AUTO[AUTO 调度队列/重试/死信（深链，RUN 只读）]
  D -->|调度决策/输出投递| AUTO
  D -->|审计串链| AU[既有运行台账/审计（跳转）]
  D -->|来源订阅/授权| EXT[Agent 市场 / 授权页（只读跳转）]
```

### 导航规则

1. 二级导航固定顺序：运行监控 → 高风险复核 → 终止与补偿；Lease 页面已 `SUPERSEDED`（归 DELIV），只在 RUN-02 详情内以只读摘要出现。
2. 列表角标只显示**当前用户可处理**的待办数（复核数、终止未达安全点数、补偿待处置数）；无权限不显示角标，避免泄露他人工作负载。
3. 详情页保留来源列表的筛选、标签页与滚动位置（返回不重置）。
4. 详情内跨对象下钻（复核/终止/审计/来源）用独立页面并带面包屑返回；Lease 深链目标为 DELIV DLV-C04。
5. `AWAITING_REVIEW`、`TERMINATING`、`TERMINATED_UNCERTAIN`、`OFFLINE_HALTED` 在任何列表/详情/通知中都**不允许只靠颜色表达**，必须带文字状态（REQ-UI-006 类推）。

## 4. 菜单与权限可见性（建议 Action）

| 入口 / 动作 | 显示条件（能力投影） | 无能力时 | 说明 |
|---|---|---|---|
| 运行监控 | `run.run.read` | 隐藏入口；深链统一 404/403 | 按租户 + 授权范围过滤 |
| TaskRun 详情 | `run.run.read` | 404/403 不泄露存在性 | 敏感证据另需 `run.evidence.read` |
| 终止 / 补偿决策 | `mkt.session.terminate / mkt.automation.terminate`（终止）/ `run.compensation.read + sec.compensation.approve`（补偿） | 按钮禁用 + 原因文本（不静默隐藏全部按钮，避免误判） | 均写审计；人工终止原因仅 MANUAL/SAFETY_POLICY |
| 派发队列 / 重试 / 死信重放 | AUTO 权限（不在 RUN） | RUN 只读 + 深链 | **RUN 不提供按钮**（G3/A4） |
| 高风险复核队列 | `mkt.automation.review` 或存在可复核任务 | 隐藏 | 复核人视角 |
| 复核决策 | `mkt.automation.review` + `reviewPolicy.reviewerRole` + 职责分离 | 禁用 + 职责分离说明 | 仅复核人；超时升级不改变人工决策要求 |
| 终止与补偿 | `run.termination.read` | 隐藏 | 补偿：读 `run.compensation.read`；处置审批 `sec.compensation.approve` |
| Lease（已 SUPERSEDED） | — | — | 页面/数据/API 权威归 DELIV DLV-C04；RUN-02 只读摘要，不提供手动续租 |
| 证据原文 / 下载 | `run.evidence.read` + 敏感查看 | 隐藏/禁用 + 原因 | 查看原文写 `SENSITIVE_VIEW` 审计 |

> 原则：菜单隐藏不作为授权；所有深链与动作仍由服务端 PEP 判定并返回统一错误。原型提供「身份」切换仅用于走查，不代表真实权限。

## 5. 各页面信息结构（区块优先级）

### RUN-01 运行监控（P18）

优先级：① 运行态势（指标条 + 无容量告警）→ ② 标签页（当前工作集）→ ③ 筛选与搜索 → ④ 运行列表 → ⑤ 行内动作；派发队列为独立只读投影。

- 标签页：`运行中` / `待复核` / `失败与死信` / `终止中` / `已终止` / `派发队列（AUTO）`。**不设"成功"主标签**（G6）；状态筛选可检索 `COMPLETED` 与输出投递状态（已投递/投递失败），成功去向明确。
- 每行固定显示：TaskRun ID、标题/模式、来源（订阅/授权）、状态、风险、池/实例、当前步骤或进度、等待/已运行时长、Lease 状态、动作。
- **派发队列（AUTO）**：主键 `dispatchKey`，不是 TaskRun；只读展示 `QUEUED/DISPATCHING/DISPATCHED/REJECTED/SKIPPED/DUPLICATE/CANCELLED`、位次/TTL、attempts、lastError、已创建的 taskId；**不提供终止/取消**，动作只有「在 AUTO 查看」。无容量时页面级 amber 告警，禁止静默丢弃（PR-29）。
- 失败行显示重试次数 `n/上限`、错误码与死信来源（RUN/OUTPUT/COMPENSATION）；**RUN 不提供重试按钮**，动作是「AUTO 重试/死信 ↗」（G3）。
- 死信是独立对象（按来源分类），不在 RUN 处置；补偿死信单独按 OQ-SEC-07。
- 待复核行显示风险原因、SLA 与"外部写已阻断（未发生）"。

### RUN-02 TaskRun 详情

优先级：① 状态与主操作（终止/复核/AUTO 深链）→ ② 状态横幅 → ③ 状态时间线 → ④ 当前执行事实 → ⑤ 标签页（概览/调度决策/工具与副作用/输出与投递/证据/终止/复核）→ ⑥ 右栏固定事实、Lease、复核、审计。

- **固定执行事实**（不可变）：Release / Artifact / RolePackage / ContextSnapshot / Runtime / Assignment / **来源版本（subscriptionRevision 或 Grant+组织岗位）**。用 `ID + digest` 成对展示；重试不得换版本（无 PIN）。
- **状态时间线**：调度 → 运行 →（人工复核）→ 终止请求 → 安全点/宽限 → 终态；done / current / error 三态。
- **状态横幅**必须区分：
  - `AWAITING_REVIEW`：**结果投递前闸门**；任务执行已完成，输出**尚未投递**；复核期间释放槽位/Lease（H-1）、建立 `ReviewHold`；通过后按 payloadHash 投递；
  - `TERMINATING`：已请求终止 ≠ 已终止，实际安全点（人工不选）+ grace deadline；
  - `TERMINATED` + `isPartial`：安全点到达，部分完成是**标记**不是状态；
  - `TERMINATED` + `reviewDecision=REVIEW_REJECTED`：复核驳回，结果未投递；
  - `TERMINATED_UNCERTAIN`：grace 超时/证据截止/资源吊销等未达安全点，系统自动 SP3，结果不确定；
  - `COMPLETED`：输出投递状态（已投递/失败/死信由 AUTO）。
- 「调度决策」区块：`dispatchDecision`（候选、过滤原因、评分、容量快照、policy、decidedAt），只读自 AUTO。
- 「输出与投递」区块：`outputState`、target、receipt、at、retries、deadLetter、`requireCompleted/requireReviewed`。
- 详情页的「终止」必须走确认弹窗（见 Wireframe §3），不能在列表双击直接终止。

### 终止确认弹窗（D2）

① 对象与当前状态（只读，含 mode/来源）→ ② 风险提示 → ③ 终止原因（**仅 MANUAL / SAFETY_POLICY**）→ ④ reasonRef → ⑤ **只读实际安全点** = max(SP1, 工具声明级别)，附公式与来源 → ⑥ 系统触发原因只读列表（人工不可选）→ ⑦ 影响范围 → ⑧ 提交（幂等 + expectedStatus CAS）。

- **不提供** SP0～SP3 单选、不提供 SP3 勾选；SP3 只在 grace 超时后由系统自动升级，并标记 `TERMINATED_UNCERTAIN`。
- 同一 runId 只有一条活跃终止记录；重复提交返回既有 terminationId（200），不因原因不同新建或判冲突。
- 提交后返回 terminationId，页面进入「终止中」，不直接显示「已终止」。

### RUN-03 高风险复核队列（P19，一期结果投递闸门）

优先级：① 复核工作量（待复核、SLA 超时升级、已通过、已驳回、已取消）→ ② 标签页 → ③ 筛选（未复核 COMPLETED / 已复核生效 / 投递成功 / 投递失败）→ ④ 队列行（风险原因、输出摘要“未投递”、目标、SLA、复核人）→ ⑤ 打开详情。

- 队列固定声明：**一期复核只决定“是否投递结果”，不代表工具未执行；通过 ≠ 业务成功；驳回/订阅停止不投递、走终止链**。
- `ReviewHold`：复核期间执行槽位/Lease 已释放，行显示“已释放执行槽位 · ReviewHold”。
- 不设“成功”主标签；COMPLETED 在筛选里区分“未复核 / 已复核生效 / 投递成功 / 投递失败”。
- SLA 超时：`REVIEW_SLA_EXCEEDED → ESCALATE → 过期不生效`；不自动通过/驳回；升级行显示"已升级至 X"。
- 复核人资格按订阅 `reviewPolicy.reviewerRole` 与职责分离（订阅负责人/申请人/审批人）判定。

### RUN-04 复核详情（一期结果投递闸门）

① 结果未投递/超时升级横幅 → ② PDP 命中规则 → ③ **已完成的执行步骤与结果** → ④ **待投递输出（未投递）** + 投递目标/契约 → ⑤ `ReviewHold`（已释放执行槽位/Lease）→ ⑥ 时间线 → ⑦ 决策区（通过并投递/驳回/转会话 + 原因码 + 备注 + nonce）→ ⑧ 职责分离与 SLA。

- **一期没有“工具调用前复核”**：不展示“拟执行（待批）”“副作用未发生”等二期语义；工具执行事实按实际结果只读展示。
- 通过 → 按 payloadHash + 幂等 `effectKey` 投递结果（exactly-once）；驳回 → `TERMINATED(reviewDecision=REVIEW_REJECTED)`、不投递；订阅停止 → ReviewTask `CANCELLED`（不记复核人驳回）、TaskRun `TERMINATED(SUBSCRIPTION_STOPPED)`、显示“终止·未生效”。
- 转会话：只生成待办并投递到订阅负责人 DSH D05，由持有效 Grant 的用户启动会话；RUN 记录 TO_SESSION 与回执。

### RUN-05 终止与补偿列表

① 终止态势（终止中/已终止/部分完成标记/UNCERTAIN/补偿待处置）→ ② 标签页 → ③ 行（触发源、原因、实际安全点、时间链、状态、isPartial、补偿）→ ④ 打开证据详情。

- **状态与 isPartial 分开展示**；`TERMINATED_UNCERTAIN` 覆盖 grace 超时/证据截止/资源吊销等未达安全点场景，**PARTIAL 终态已删除**。
- 不把「终止中」「UNCERTAIN」显示为成功；补偿处置走 `run.compensation.read` + `sec.compensation.approve`。

### RUN-06 终止证据详情

① 完整终止状态时间线 → ② 终止字段（requestedAt/By/reason/reasonRef/实际 safePoint/deadline/evidenceDeadline/safePointReachedAt/terminatedAt/status/epoch/autoEscalated/reviewDecision）→ ③ isPartial 标记（与状态分开）→ ④ 副作用清单与补偿 → ⑤ 证据与签名（digest/keyId/purpose/signedAt/不可改写）→ ⑥ 关联（run/来源/审计/Session Lease 摘要）→ ⑦ 动作（查看 run、补偿读取/审批、下载证据）。

### RUN-07/08 Lease（SUPERSEDED）

- 按 P4/A5：SessionLease 数据/API/页面权威归 **DELIV DLV-C04**；RUN-07/08 **SUPERSEDED**，不再作为 RUN 页面。
- RUN 只在 **RUN-02** 右栏展示 Session Lease 只读摘要（leaseId/TTL/sequence/revocationEpoch）并在失效时进入终止链；**Event TaskRun 无 SessionLease（P4）**，显示"—（Event 无 SessionLease）"。
- RUN 不签发/续租/吊销/判定 Lease 有效性；不提供手动续租或心跳写入。

## 6. 跨页面数据传递与状态关系

| 来源 | 目标 | 传递 | 规则 |
|---|---|---|---|
| RUN-01 行 | RUN-02 | `runId`、来源标签页与筛选 | 返回保留筛选 |
| RUN-01 派发队列 | AUTO 调度队列 | `dispatchKey` / `sourceType=SUBSCRIPTION&sourceId=…` | 只读深链，不在 RUN 取消/重试 |
| RUN-02 | 终止弹窗 | `runId`、当前 status、mode、在途工具、工具声明安全点 | 弹窗重新读取最新状态；提交带 `expectedStatus` CAS |
| RUN-02 | RUN-04 | `reviewTaskId` | 无复核任务不显示入口 |
| RUN-03 行 | RUN-04 | `reviewTaskId`、SLA/escalation | — |
| RUN-04 决策 | RUN-03 / RUN-02 | 决策结果、时间、审计；TO_SESSION 回执 | 冲突 409，不覆盖他人决策 |
| RUN-02 / RUN-05 | RUN-06 | `terminationId` | 同一终止记录可反复查看，幂等 |
| RUN-02 | DELIV DLV-C04 | `leaseId`（仅 Session） | Lease 只读摘要；Event 无 SessionLease（P4）；页面 SUPERSEDED |
| Session E-01 | RUN | `sessionId`、`orgPositionId`、幂等键 | E-01 创建 Task(mode=SESSION)；**Ready 校验通过且 Lease ACTIVE 后，由 RUN 通过 `POST /internal/run/tasks:bind` 创建/绑定 TaskRun**（P8） |
| RUN-02 | AUTO 调度/重试 | `dispatchKey` / `sourceId` | 只读深链；AUTO 负责重试/死信重放 |
| 全部 | SEC 审计 / 运行台账 | `runId`、`traceId`、`requestId` | 只读跳转 |

**状态联动规则（P3 8 态）**

1. 复核闸门（一期结果投递闸门）：任务执行完成、输出投递前 → PDP 高危 → `AWAITING_REVIEW`（释放槽位/Lease，建 `ReviewHold`）；**通过 → 投递结果（payloadHash exactly-once）**；**驳回 → `TERMINATED`（reviewDecision=REVIEW_REJECTED）**、不投递；订阅停止 → ReviewTask `CANCELLED`、TaskRun `TERMINATED(SUBSCRIPTION_STOPPED)`。**一期不在工具调用前阻断**。
2. 任意运行态收到撤销/停用/到期/人工终止 → `TERMINATION_REQUESTED` → `TERMINATING` → `TERMINATED`（安全点）/ `TERMINATED_UNCERTAIN`（grace 超时/证据截止/资源吊销，自动 SP3）。
3. `TERMINATED` 是终态；`partial` 是 `isPartial` 标记，可出现在 `TERMINATED` / `TERMINATED_UNCERTAIN` 上，不是独立状态。
4. 派发层排队/取消用 `CANCELLED`（dispatch 状态），**不进入终止链**；`DISPATCHING` 是派发层投影、`ARCHIVED` 是归档投影，均不是 TaskRun 状态。
5. `TERMINATED*` 不因后续撤销改写已完成的 `COMPLETED`（只记录 `revokedAfterCompletion` 事实）。
6. Lease `REVOKED`/`EXPIRED`/`OFFLINE_HALTED` 是 Session 终止触发源之一；Event 无 SessionLease（P4）。

## 7. 全局元素

- 顶栏：面包屑、身份（角色 + 租户）、治理 API 同步状态、全局搜索（runId / traceId / reviewId / leaseId）、刷新。
- 原型专用（生产不出现）：右侧「演示 / 状态模拟」面板、身份切换、状态切换；`?panel=0` 可隐藏。
- Toast：动作结果、幂等命中、409 冲突、403 职责分离；均附 `requestId`。
- 危险操作：统一二次确认 + 影响范围列表（不是只有一句"确认？"）。

## 8. 响应式与密度

| 宽度 | 行为 |
|---|---|
| ≥ 1440px | 全局侧栏 224 + 工作区导航 184 + 内容；详情两栏（主列 + 318 右栏） |
| 1180–1439px | 详情右栏移到主列下方；指标条 5→3 列；表格保留横向滚动 |
| 1024–1179px | 工作区导航收起为下拉；筛选折行 |
| < 1024px | 桌面优先，不做完整移动适配；真实实施按控制台响应式规范另验 |

信息密度沿用控制台：基准字号 13px，正文 11px，表格 10px，ID/digest 使用等宽字体。

## 9. 追溯（已按 adopted decisions 更正）

| 依据 | 落点 |
|---|---|
| M-07 立即终止 / 安全点 / partial / 不改写 | 终止弹窗、RUN-02 横幅、RUN-05/06 |
| OQ-30 = **A（SP1）**（Human 已确认）；SP1 为平台下限，工具声明更强时以声明为准（D1/D2） | 终止弹窗只读实际安全点 = max(SP1, 声明)；SP0/SP2/SP3 为 Architect proposed 分级，**未经 Human 确认**，人工不可选 |
| OQ-33 / C2 / H-13 一期结果投递复核（PDP 判定，投递前人工复核）；工具调用闸门二期 | RUN-03/04；执行完成、结果未投递；ReviewHold/释放槽位 |
| OQ-46 离线 fail-closed（高风险禁止离线；旧文档曾误写 OQ-38） | RUN-02 Lease 摘要 + 终止链（Lease 页面归 DELIV） |
| DD-25 强制项 fail-closed | 依赖/证据不可用时"不继续"，不静默降级 |
| DD-28 Ready 证据 → 激活 Lease | DELIV 负责签发；RUN 只读摘要消费失效事实（A5/P4） |
| DD-31 失败与部分**装载**（PENDING） | 不用于终止 partial；终止 partial 引用 M-07 / PR-32 / immediate-termination §5 |
| A6 / F-I2 P18/P19 归 RUN；AUTO 深链 | RUN-01/03、§1.1 |
| A4 / G3 派发队列、重试、死信重放归 AUTO | RUN-01 派发队列只读投影、失败行深链 |
| C3 + P3 终止链；partial 是标记；UNCERTAIN 进 TaskRun；派发层 CANCELLED | RUN-02/05/06、§6 |
| D2 人工不选安全点；原因仅 MANUAL/SAFETY_POLICY；超 grace 自动 SP3 | 终止弹窗、RUN-06 |
| **RUN-R1** grace 超时 → 自动 SP3 → `TERMINATED_UNCERTAIN`；删除 PARTIAL 状态 | RUN-02/05/06、状态矩阵、原型 |
| **RUN-R2** TaskRun 8 态；REJECTED→TERMINATED(REVIEW_REJECTED)；DISPATCHING/ARCHIVED 为投影 | §2 8 态说明、§6、状态矩阵 |
| **RUN-R3** Event 无 SessionLease；Lease 页面 SUPERSEDED | §1.1、§5、RUN-02 摘要 |
| **RUN-R4** ReviewTask CANCELLED；TO_SESSION 是决策结果 | RUN-03/04 |
| **RUN-R5** Action 收敛（P5 方案 A）+ `POST /internal/run/tasks:bind` | §4、§6、handoff |
| F-B1 派发队列 ≠ TaskRun | RUN-01 派发队列、§2 |
| F-B2 / H-13 结果投递闸门（一期） | RUN-02/03/04 样例与横幅；工具调用闸门=二期 |
| F-B3 安全点默认/追溯更正 | 本节、终止弹窗 |
| F-B4 重试不换版本 | RUN-02 固定事实、AUTO 深链说明 |
| F-B5 partial 语义 | RUN-02/05/06 |
| F-B6 Event↔Subscription、Session↔Grant；人工原因限定 | 样例数据、终止弹窗 |
| PR-29 无容量不静默丢弃；PR-33/PR-44 | RUN-01 告警、版本冻结、Lease fail-closed |
| AC-1 AWAITING_REVIEW、AC-2 安全点/partial、AC-3 Lease 失效消费（P4 改写） | RUN-03/04、RUN-05/06、RUN-02 Lease 摘要 |
| REQ-UI-006 状态不只靠颜色 | 全部页面状态 pill |
