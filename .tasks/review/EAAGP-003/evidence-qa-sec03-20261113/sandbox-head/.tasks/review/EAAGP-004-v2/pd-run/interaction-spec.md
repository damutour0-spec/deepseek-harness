# RUN 模块 Interaction Spec — 交互行为与状态变化（T4-RUN，2026-11-12 返工版）

- 文档状态：`DRAFT`（PD 交付；设计基线未经 Human 冻结，不构成实施授权）
- 返工依据：`decisions/adopted-decisions.md`（A6/C3/D2）与 `design-review-decision-table.md`；修复评审 F-B1～F-B6、F-I2
- 上游：[IA](./information-architecture.md)、[Wireframe](./wireframe.md)、[UI State Matrix](./ui-state-matrix.md)、[Design Handoff](./design-handoff.md)
- 原则：RUN 只做**执行事实投影**；终止/复核/补偿为服务端权威动作；派发队列/重试/死信重放归 AUTO。

## 1. 交互总则

1. **请求已受理 ≠ 已生效**：终止、复核、补偿提交后进入中间态，以服务端回执推进。
2. **一期复核是「结果投递闸门」**（H-13）：任务执行已完成，结果在**投递前**复核；复核期间不投递任何结果；通过后按 payloadHash 投递。**一期不做工具调用前复核**（二期独立立项，先实测会话续接）；不得声称“复核前无外部副作用”。
3. **人工终止不选安全点**（D2）：实际安全点 = `max(SP1, 工具声明级别)`，UI 只读显示；超 grace 自动 SP3 + `TERMINATED_UNCERTAIN`。
4. **人工终止原因限定**：`MANUAL` / `SAFETY_POLICY`；系统原因（Grant 撤销、订阅停用、资源吊销、Lease 到期、超时、配额）只由触发源写入，人工不可选。
5. **派发队列不是 TaskRun**（F-B1）：排队项主键 `dispatchKey`，RUN 只读投影 + AUTO 深链；取消排队/重试/死信重放由 AUTO 执行。
6. **partial 是标记不是状态**（C3/P3）：`isPartial` 与状态 pill 分开展示；**grace 超时 → 自动 SP3 → `TERMINATED_UNCERTAIN`（无 PARTIAL 终态）**。
7. **不提供暂停**（H-12）：页面无暂停按钮，`/pause` 409；「稍后继续」= 停止后重跑。
8. **停止文案按实测校准**（2026-11-13）：SP2 `shutdown` 回执 **15–194ms**、进程 **98–233ms** 退出（已测立即中断）；SP1 停止标志在工具调用间隙生效，停止延迟 **5.4–7.6s**（含在途工具 + 下一轮模型决策）；grace **10s**，超时自动 SP3 并判 `TERMINATED_UNCERTAIN`。
9. **状态不只靠颜色**；错误/冲突/未知均提供 `requestId` 与下一步。
10. **不自动刷新覆盖操作**：提交中禁用动作；弹窗打开时暂停轮询。

## 2. 页面级交互

### RUN-01 运行监控

| 交互 | 行为 | 边界/异常 |
|---|---|---|
| 切换标签页 | 运行中 / 待复核 / 失败与死信 / 终止中 / 已终止 / 派发队列（AUTO）；保留筛选；重置游标 | 失败保留已加载数据 + 错误条 |
| 筛选/搜索 | 300ms 防抖；状态筛选可选 `COMPLETED` 与输出投递状态（已投递/投递失败）；空结果区分"无数据/筛选过窄" | 失败不显示为 0 |
| 刷新 | 只读刷新；运行中 10s、列表 30s 轮询 | 失败保留旧数据 + 同步时间 |
| 打开运行 | 进入 RUN-02；返回恢复筛选 | 不可见 → 统一 404 |
| 派发队列行 | 只读展示 dispatchKey/订阅/触发/优先级/状态/位次/TTL/attempts/lastError/taskId；动作仅「在 AUTO 查看」 | RUN **无**终止/取消/重试按钮；AUTO 不可用 → 深链提示 |
| 失败/死信行 | 只读显示错误码、重试 n/上限、死信来源（RUN/OUTPUT/COMPENSATION） | 「AUTO 重试/死信 ↗」只跳转，不在 RUN 执行 |
| 终止（行内） | 打开 RUN-02 终止确认弹窗（只对 RUNNING/AWAITING_REVIEW 的 TaskRun） | 终态/派发层项无终止；状态已变 → 409 |
| 复核（待复核行） | 进入 RUN-04 | 无 `mkt.automation.review` → 403；无 reviewerRole 只读 |
| 加载更多 | 游标分页；失败保留已加载行 | — |

### RUN-02 TaskRun 详情

| 交互 | 行为 | 边界/异常 |
|---|---|---|
| 刷新 | 只读刷新分区；状态变化重绘横幅与动作集 | 分区失败保留其他分区 |
| 终止 | 打开终止弹窗；预检在途工具/副作用/输出契约/工具声明安全点 | 只有 RUNNING/AWAITING_REVIEW 可终止；终态/派发层禁用 |
| 复核 | 跳转 RUN-04 | 冲突 → 冲突面板 |
| 输出与投递 | 切到 output 标签；展示 outputState/回执/重试/死信 | 投递失败的重试/死信由 AUTO |
| 调度决策 | 切到 dispatch 标签；展示候选/过滤原因/评分/容量快照/policy/decidedAt | 只读自 AUTO，不重新调度 |
| 查看证据 | 切到证据标签；敏感原文/下载需额外权限 | 403 不泄露内容 |
| 打开 Lease 摘要 | 仅 Session 运行在 RUN-02 显示只读摘要；深链 DELIV DLV-C04 | Event 无 SessionLease（P4），不展示 |
| AUTO 深链 | 失败/死信/派发相关动作跳 AUTO | 原型以 toast 说明，不产生真实跳转 |

### 终止确认弹窗（D2）

| 交互 | 行为 |
|---|---|
| 打开 | 重新读取最新状态并计算实际安全点（`max(SP1, 工具声明)`） |
| 原因 | 下拉只有 `MANUAL` / `SAFETY_POLICY`；未选时「确认终止」禁用并给原因文本 |
| reasonRef | 可选，自动带出来源 ID，可改 |
| 实际安全点 | **只读**：显示级别、平台下限 SP1、工具声明级别、公式；无 radio/无 SP3 勾选 |
| 系统触发原因 | 只读列表（按 mode 展示 GRANT_REVOKED / SUBSCRIPTION_STOPPED / RESOURCE_INVALID / LEASE_EXPIRED / TIMEOUT / QUOTA_EXCEEDED），说明人工不可选 |
| 影响范围 | 在途工具、已发生的副作用（结果投递复核不改变已执行事实）、下游输出契约、partial 进度、审计事件 |
| grace 说明 | 超过 grace（默认 10s）自动升级 SP3，结果 `TERMINATED_UNCERTAIN`；SP2 `shutdown` 实测 15–194ms 回执 / 98–233ms 退出，超时未退才 taskkill 整树 |
| 提交 | 单飞；`Idempotency-Key` 以 runId 当前活跃终止记录为准（同一 runId 只有一条）；重复提交返回既有 terminationId（200） |
| 成功 | 关闭弹窗 → 详情进入 TERMINATION_REQUESTED/TERMINATING → toast 显示 terminationId 与"已请求终止，尚未终止" |
| 409 | 状态已变化：横幅 + 刷新后的动作集，不自动重放 |
| 403/422/503 | 原因 + requestId；保留输入，允许重试 |

### RUN-03 复核队列（一期结果投递闸门）

| 交互 | 行为 |
|---|---|
| 标签页 | 待复核 / SLA 超时升级 / 已通过 / 已驳回 / 已取消；保留筛选 |
| 筛选 | 未复核（COMPLETED）/ 已复核生效 / 投递成功 / 投递失败；不设“成功”主标签 |
| 打开 | 进入 RUN-04；不自动认领（认领/改派为后续项，见评审 F-P2） |
| ReviewHold | 行显示“已释放执行槽位 · ReviewHold”；结果摘要为“待投递/未投递” |
| SLA | 超时显示"超时 Xm"；升级行显示 `REVIEW_SLA_EXCEEDED → ESCALATE`、升级对象；**不自动通过/驳回**；结果不投递 |
| 轮询 | 30s；有未提交决策草稿时暂停 |

### RUN-04 复核详情（一期结果投递闸门）

| 交互 | 行为 | 边界/异常 |
|---|---|---|
| 阅读证据 | PDP 规则、**已完成的执行步骤与结果**、**待投递输出（未投递）**、投递目标/契约；不展示“拟执行/未发生”二期语义 | 敏感字段需权限 |
| ReviewHold | 显示执行槽位已释放、Lease 已释放；可重新调度其他任务；结果仍绑定 payloadHash 未投递 | 释放失败 → 明确告警，不显示“已释放” |
| 通过并投递 | 二次确认（列明投递范围/下游）；提交带 decisionNonce；成功后按 payloadHash/effectKey exactly-once 投递 | 已被他人决策 → 409；不覆盖；投递失败 → 显示投递失败/死信，不显示成功 |
| 驳回 | 必填原因码 + 可选备注；**不投递**，TaskRun → `TERMINATED(REVIEW_REJECTED)` | 原因码缺失 → 禁用 |
| 转会话 | 生成待办并投递到订阅负责人 DSH D05，由持有效 Grant 的用户启动；RUN 记录 TO_SESSION 与回执 | 无会话启动权限 → 说明；不在控制台创建 Session |
| 订阅停止 | ReviewTask `CANCELLED`（不记复核人驳回）；TaskRun `TERMINATED(SUBSCRIPTION_STOPPED)`；显示“终止·未生效”；结果未投递 | 不得走 AWAITING_REVIEW→TERMINATED 直达边 |
| 超时升级 | 显示升级横幅；决策仍需人工完成，不自动通过/驳回 | — |
| 职责分离 | 仅 `reviewPolicy.reviewerRole` 复核人可决策；订阅负责人/申请人/审批人不可自审 | 服务端二次校验 |

### RUN-05 / RUN-06 终止与补偿

| 交互 | 行为 |
|---|---|
| 标签页 | 全部 / 终止中 / 已终止 / 部分完成（isPartial 标记）/ UNCERTAIN / 补偿待处置 |
| 状态与标记 | 状态 pill 与 `isPartial` 标签分开；`TERMINATED` 可带"部分完成 n/m"；grace 超时/证据截止/资源吊销 → `TERMINATED_UNCERTAIN` |
| 打开证据 | 进入 RUN-06；只追加、不删除 |
| 补偿决策 | 抽屉：确认补偿 / 拒绝 / 转人工 + 必填原因；UNKNOWN 副作用优先人工确认；禁止自动回滚 |
| 证据下载 | 需 `run.evidence.read` + 审计授权；导出任务异步 |

### Lease（SUPERSEDED，P4/A5）

| 交互 | 行为 |
|---|---|
| 页面 | **RUN-07/08 SUPERSEDED**，页面权威归 DELIV DLV-C04；RUN 不再有独立 Lease 页面 |
| RUN-02 摘要 | 仅 Session 运行显示 `leaseId / expiresAt / sequence / revocationEpoch / status` 只读摘要 + "在 DELIV 查看 Lease ↗" |
| 失效消费 | DELIV 写入 REVOKED/EXPIRED/OFFLINE_HALTED → RUN 消费后进入终止链（`LEASE_EXPIRED`/`OFFLINE_HALTED`），不自行判定有效性 |
| Event | **Event TaskRun 无 SessionLease（P4）**；不展示 Event 租约 |
| 禁止 | 不提供手动续租、心跳写入、吊销或 Lease 有效性判定 |

## 3. 异步、幂等与并发

| 动作 | 幂等键 | 并发控制 | 中间态 | 终态 |
|---|---|---|---|---|
| 终止 | `runId` 当前活跃终止记录（不再用 reason/safePoint 组键） | `expectedStatus` CAS + `revocationEpoch` | `TERMINATION_REQUESTED → TERMINATING` | `TERMINATED` / `TERMINATED_UNCERTAIN`（+ `isPartial` 标记） |
| 复核决策 | `reviewTaskId + decisionNonce` | nonce 一次性 + 版本 CAS | 提交中 | `APPROVED` / `REJECTED` / `CANCELLED`；`TO_SESSION` 是决策结果不是状态 |
| 补偿决策 | `compensationId + decisionNonce` | 状态 CAS | 决策中 | `APPROVED/REJECTED/MANUAL`（补偿任务状态另计） |
| 重试 | **不在 RUN**（AUTO）；AUTO 用订阅当前 ACTIVE revision、无 PIN | AUTO 负责 | — | 新 TaskRun |
| 派发取消 | **不在 RUN**（AUTO）；派发层 `CANCELLED` | AUTO 负责 | — | — |

**轮询与退避**：列表 30s；运行中 10s；终止中 3s（终态或 2min 后降 10s）；失败退避 2→4→8→16→30s；页面隐藏暂停。

## 4. 错误与降级

| HTTP / 错误码 | UI 表现 | 允许动作 |
|---|---|---|
| 400 `RUN_INVALID_ARGUMENT` | 字段级错误 + 表单不关闭 | 修正重试 |
| 403 `RUN_FORBIDDEN` / `REVIEW_DUTIES_SEPARATION` | 面板/按钮禁用 + 原因 + requestId | 返回 |
| 404 `TASK_RUN_NOT_FOUND` / `TERMINATION_NOT_FOUND` / `LEASE_NOT_FOUND` | 统一 404，不泄露存在性 | 返回列表 |
| 409 `TASK_RUN_INVALID_TRANSITION` | 状态已变横幅 + 刷新动作集 | 刷新 / 重新确认 |
| 409 `TERMINATION_ALREADY_REQUESTED` | 幂等成功，展示既有终止记录 | 打开终止证据 |
| 409 `TERMINATION_CONFLICT` | 不允许终止（终态/归档） | 查看证据/台账 |
| 422 `TERMINATION_EVIDENCE_INVALID` | 证据无效 + 字段定位 | 人工补证 |
| 409 `REVIEW_ALREADY_DECIDED` | 冲突面板，决策禁用 | 刷新/返回 |
| 409 `REVIEW_SLA_EXCEEDED` | 升级横幅，结果不生效 | 人工决策/按策略 |
| 503 `RUN_API_UNAVAILABLE` | 保留已加载内容 + 错误条 + 重试 | 重试 |
| 超时/网络中断 | 结果不确定，提示"可能已受理，请刷新确认"；终止不直接重放 | 刷新/查看终止记录 |

## 5. 键盘与可访问性

- Tab 顺序：跳过导航 → 面包屑 → 标题 → 标签页 → 筛选 → 列表 → 行操作。
- 弹窗焦点进入 / 循环 / Esc 关闭（提交中除外）；关闭后焦点回触发按钮。
- 危险按钮文案具体："确认终止""通过并生效"。
- 状态 pill `role="status"`；进度条有文本替代。
- 状态同时有文字与符号（● ▲ ✕ ✓）；颜色对比满足正文可读。

## 6. 明确禁止（设计约束，返工后）

1. 不把派发队列项当 TaskRun；不显示 runId 主键；排队项不提供终止/取消。
2. 不在 RUN 提供运行重试/死信处置按钮；只在 AUTO。
3. 不让人工选择安全点；不提供 SP3 勾选；不把 SP2 标为"高风险默认"。
4. 不让人工选择系统终止原因（GRANT_REVOKED/SUBSCRIPTION_STOPPED/…）。
5. 一期不把复核画成“工具调用前闸门”；不声称“复核前无外部副作用”；不展示“拟执行（待批）/副作用未发生”二期语义。
6. 不提供暂停按钮；`/pause` 必须 409；“稍后继续”只能是停止后重跑。
7. 不把 `isPartial` 当状态；不把 `TERMINATED_UNCERTAIN` 用于安全点正常结束。
8. 不把 Event 运行挂到 Grant 名下；Event 一律 Subscription（Session ↔ Grant）。
9. 不提供手动续租/心跳写入；Lease 页面归 DELIV，RUN 只保留 RUN-02 只读摘要；Event 无 SessionLease（P4）。
10. 不把 `AWAITING_REVIEW`/`TERMINATED_UNCERTAIN` 显示为成功；不把复核驳回记成 REJECTED TaskRun 状态；不把“结果未投递”写成“已成功”。
11. 不自动回滚外部业务写；补偿必须显式、经审批、留审计。
