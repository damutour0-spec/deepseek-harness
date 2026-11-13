# AUTO 模块交互规格（返工版 v3）

- 文档状态：`draft-for-human-review`
- 模块：T4-AUTO（调度队列 / 调度器健康 / G3 操作）
- 页面/IA：[01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md)；线框：[02-wireframe.md](./02-wireframe.md)；状态：[04-ui-state-matrix.md](./04-ui-state-matrix.md)
- 原型：[prototype/auto-console.html](./prototype/auto-console.html)
- 决策依据：[adopted-decisions.md](../decisions/adopted-decisions.md) A2/A4/A6/G1/G2/G3/G6

## 1. 全局交互

| 交互 | 行为 | 反馈 | 边界 |
|---|---|---|---|
| 运行中心导航 | 切换运行监控/复核/调度队列/健康/终止/审计 | 选中态、面包屑 | AUTO 只在运行中心；其他入口由 RUN 提供 |
| 角色切换（原型） | AUTO 值班/平台运维/审计员/业务负责人/受限 | 按钮与操作即时投影 | 生产由 SSO/Principal 决定 |
| 搜索/筛选 | 保留在 URL query；返回可复现 | 结果计数与表格同源 | 不返回无权记录 |
| 刷新/自动刷新 | 队列 15s、健康 30s | 数据时间/asOf 更新 | 刷新不产生副作用 |
| 状态模拟（原型） | 空/加载/错误/无权限/冲突/STALE/UNKNOWN/部分降级/能力不支持/DEGRADED | 页面按状态矩阵重渲染 | 仅原型 |
| 深链 | 订阅→MKT-10、池→FLT-P02、运行→RUN-02、审计→SEC | 打开目标模块（原型显示外部深链弹窗） | 权限/404 由目标模块负责 |
| 复制 ID | dispatchKey/taskId/requestId | toast“已复制” | 原文完整可核对 |

## 2. AUTO-01 调度队列

### 2.1 分栏与筛选

- 分栏：全部 / 排队中 / 派发中 / 已派发 / 拒绝·跳过 / 死信 / 重复 / 取消；计数与过滤同源。
- 筛选：状态、订阅（显示当前 ACTIVE revision）、触发类型、池、时间范围、关键词（dispatchKey/taskId/subscriptionId）。
- 切换分栏只改变列表，不改变统计（统计为全局口径，需注明）；空结果用空状态，不显示错误。
- 清除筛选后恢复全部；URL query 可复现（如 `?tab=rejected`）。

### 2.2 行交互

| 交互 | 行为 | 结果 |
|---|---|---|
| 点击 dispatchKey/行/详情 | 打开 AUTO-03 抽屉 | 抽屉重读最新状态；背景保留队列 |
| 取消 | 仅 QUEUED 且有 `dispatch.cancel` | 打开 M01；确认后 CANCELLED、无 TaskRun、写审计 |
| 重试 | 仅 REJECTED 且 `toolState=NOT_INVOKED`（工具未执行；池/TTL/配额/输入/已执行/结果待核实不可）且订阅 ACTIVE 且有 `dispatch.retry` | 打开 M02；确认后**同 dispatchKey**、attemptNo+1、新 attempt（RETRY）+ 重新候选 + 新 TaskRun；最多 3 次 |
| 死信重放 | 仅死信、未重放、非结果待核实、订阅 ACTIVE、有 `dispatch.replay` | 打开 M03；确认后**同 dispatchKey**、attemptNo+1、新 attempt（REPLAY）、保留 eventId |
| Task/RUN 链接 | 有 taskId 时显示 | 深链 RUN-02（只读） |
| 池徽标 | 只读状态 | 深链 FLT-P02；无池操作 |
| 订阅链接 | 订阅名称 | 深链 MKT-10（只读） |

### 2.3 行内状态表达

- QUEUED：`排队中` + 第 N 位 + TTL 剩余；若订阅 PAUSED，显示“不派发，等待/取消”。
- DISPATCHING：`派发中` + 租约至；超过租约由调度器重置（健康页可见租约重置计数）。
- DISPATCHED：`已派发` + RUN 只读状态（运行中/待复核/执行失败）；**不写“成功/完成”**。
- REJECTED：`已拒绝` + `EVT_*`；回执原因可见。
- SKIPPED：`已跳过` + `EVT_INPUT_MISSING`；重试按钮不出现（需重新触发/修复输入）。
- DUPLICATE：`重复` + 原 dispatchKey；不提供重试。
- CANCELLED：`已取消` + 操作者/原因；终态。

### 2.4 池状态对排队项（AUTO-R2）

| 池状态 | QUEUED 行为 | UI | 错误码 |
|---|---|---|---|
| ACTIVE | 正常派发；曾冻结则恢复 TTL 计时（有效 TTL = queueTtlMs + 冻结时长） | 正常 | — |
| PAUSED | 保留 QUEUED、冻结 TTL（`ttlPausedAt`）；不计 no-capacity；超过 `maxPauseHoldMs` → REJECTED | “TTL 冻结” + 池徽标 PAUSED | `EVT_POOL_PAUSED_TIMEOUT` |
| DRAINING | 立即 REJECTED；payload 保留 30 天供重放 | 拒绝行 + 原因 | `EVT_POOL_DRAINING` |
| CLOSED | 立即 REJECTED + 告警 | 拒绝行 + 告警 | `EVT_POOL_CLOSED` |

- 运行中任务不因池状态终止；池状态不是撤权，不 bump epoch。
- `CAND_*`（候选原因）与 `EVT_POOL_*`（池状态拒绝）分开显示，不互相替代。
- 死信只读；无关闭/删除入口，非结果待核实时处置为“死信重放”。`INVOKED_RESULT_UNKNOWN`（结果待核实）死信无重试/重放入口，需人工核实/补偿。

### 2.5 重试分类（TC-AUTO-01/02）

| 工具状态 | 自动重试 | 人工重试 | 重放 | UI |
|---|---|---|---|---|
| `NOT_INVOKED`（工具未执行） | ✓，最多 3 次（attemptNo≤4） | ✓ | — | 显示“重试”；弹窗说明同 dispatchKey/attemptNo+1/新 TaskRun |
| `INVOKED`（工具已执行） | ✗ | ✗ | ✗ | 不显示重试/重放；进死信/补偿 |
| `INVOKED_RESULT_UNKNOWN`（结果待核实） | ✗ | ✗ | ✗ | 死信只读“结果待核实”；无操作入口 |

- 工具状态来自 FLT 工具事件；无 STARTED = 未调用；有 STARTED 无 FINISHED/结果未知 = 结果待核实。
- 自动重试仅用于派发/执行前失败（`EVT_DISPATCH_FAILED`/`EVT_NODE_LOST`/`EVT_DISPATCH_LEASE_EXPIRED`/`EVT_CANDIDATE_RACE`）；TTL/池/配额/输入/订阅非 ACTIVE 均不重试。
- 每次重试/重放重新做候选判定（`CAND_*`），使用当前 ACTIVE revision；不新增 dispatch 行。

## 3. AUTO-03 派发详情抽屉

| 区块 | 交互 | 说明 |
|---|---|---|
| 头部 | 状态 pill、订阅/当前 revision、关闭 | 状态变化时提示刷新 |
| G3 操作 | 取消/重试/重放 | 按状态+权限+订阅 ACTIVE 投影；禁用给原因 |
| 订阅与触发 | 订阅深链、当前 revision、触发/bucket | 原派发 revision 与当前不同时显示 `r2 → r3` |
| 派发事实 | attemptNo、attemptKey/runKind、last_error、队列/TTL、租约、死信 | 只读 |
| 池（只读） | 状态徽标 + FLT-P02 深链 | 无池操作 |
| 调度决策 | 候选表、`CAND_*`、评分、容量快照、decidedAt | 只读；无决策时说明 |
| 执行事实（RUN） | taskId/runId/RUN 状态 + 深链 | AUTO 不复制执行状态 |
| 时间线/审计 | 触发→入队→候选→派发→Task→取消 | 审计只读，按权限 |

- 抽屉打开时重新读取；终态不显示 G3 操作。
- 操作成功后就地刷新队列与抽屉；操作失败保留弹窗并显示错误码。
- ESC/点击遮罩关闭抽屉；返回队列保留分栏/筛选。

## 4. G3 操作

### 4.1 取消排队（M01）

1. 前置：QUEUED + `dispatch.cancel`；非 QUEUED 不显示按钮。
2. 确认弹窗：dispatchKey、订阅/当前 revision、位次/TTL、影响（CANCELLED、无 TaskRun、审计）。
3. 原因必填、备注可选、确认勾选。
4. 成功：记录 CANCELLED；队列统计更新；toast；写审计。
5. 失败：409 已处理/状态变化 → 提示刷新；403 无权限 → 按钮禁用。

### 4.2 重试（M02）

1. 前置：REJECTED/死信 + 订阅 ACTIVE + `dispatch.retry`。
2. 弹窗显示：原记录/原 revision → 当前 ACTIVE revision；**同 dispatchKey**、attemptNo+1、新 `market_dispatch_attempt`（`runKind=RETRY`、`lineageId=subscriptionId`）、新 TaskRun；原记录/尝试不变。
3. 订阅非 ACTIVE：显示原因，确认禁用；提供 MKT-10 深链。
4. 确认后：重新调用 FLT 候选判定；结果可能新 QUEUED / REJECTED（显示 `CAND_*`/`EVT_*`）；写审计。
5. 不允许选择旧 revision、不允许改参数/版本。

### 4.3 死信重放（M03）

1. 前置：死信、未重放、订阅 ACTIVE、`dispatch.replay`、能力已开通。
2. 弹窗显示：deadLetterId、原 eventId、重试次数、保留期、原 revision → 当前 ACTIVE。
3. 确认后：**同 dispatchKey**、attemptNo+1、新 attempt（`runKind=REPLAY`、保留 eventId）；重新候选；新 TaskRun；原死信记录只读保留并标记已重放。**死信不可关闭；非结果待核实可重放。**
4. 补偿类死信不在本入口（OQ-SEC-07）。
5. 能力未开通（S-CAP）：按钮禁用 + 原因；不隐藏死信记录。

### 4.4 幂等与审计

- 操作按钮提交后禁用，防重复；后端需幂等键/CAS（建议）。
- 每次操作写审计：who/when/dispatchKey/action/reason/result/requestId。
- 重复取消/重放返回同一结果或明确 409；不产生第二次 TaskRun/副作用。

## 5. AUTO-02 调度器健康

| 交互 | 行为 | 反馈 |
|---|---|---|
| 刷新/自动刷新 | 30s 重读 | 更新 asOf/指标 |
| 实例查看 | 只读表 | 主/备、心跳、租约 |
| 告警查看 | 只读列表，点击可去队列 | 不提供关闭/确认写操作 |
| 跨订阅行 | 只读；深链 MKT-10 | 不显示无权订阅 |
| 触发拒绝 | 只读原因码 | `SUB_TRIGGER_REJECTED` 子原因 |
| 趋势 | 示意 p50/p95 | 标注建议阈值，不宣称实测 |

状态：HEALTHY/DEGRADED/DOWN/STANDBY；指标过旧 S-S；部分指标缺失 S-PART；调度器不可达 S-UNKNOWN。DEGRADED 不阻断只读，但建议观察后操作 G3。

## 6. 嵌入组件交互

### AUTO-C01 调度决策卡（RUN-02）

- 只读；展示 dispatchKey/策略/池/容量/候选/选中/decidedAt。
- “在调度队列中查看”深链 AUTO-03；按 AUTO 权限，AUTO 不可用时卡片显示无权限，RUN 其余内容不受影响（S-PART）。
- RUN 不修改 AUTO 数据；AUTO 不修改 RUN 执行事实。

### AUTO-C02 订阅调度运行态子区（MKT-10）

- 只读展示当前 ACTIVE revision、队列深度、配额、最近派发、24h 派发/拒绝/死信/取消。
- 深链 AUTO-01；不提供编辑；参数修改走 MKT 新 revision（AS-INV-03）。
- AUTO 数据不可用时显示“调度数据不可用”，不阻断 MKT 订阅配置（S-PART）。

### AUTO-C03 池状态徽标

- 只读状态；点击深链 FLT-P02；无暂停/排空/关闭/新建。
- 状态 `asOf` 过旧 → “状态未知”，不显示为 ACTIVE。

## 7. 权限与按钮状态

| 操作 | 建议 Action | 无能力表现 |
|---|---|---|
| 查看队列/健康/详情 | `mkt.automation.dispatch.read` | 入口隐藏/深链 403；不显示对象存在性 |
| 取消排队 | `mkt.automation.dispatch.cancel` | 按钮隐藏/禁用 + 原因 |
| 重试 | `mkt.automation.dispatch.retry` | 按钮隐藏/禁用 + 原因 |
| 死信重放 | `mkt.automation.dispatch.replay` | 按钮隐藏/禁用 + 原因 |
| 池配置/状态 | `mkt.pool.manage`（FLT） | AUTO 不提供；只读徽标 |
| 订阅参数/停用 | `mkt.automation.manage`（MKT） | AUTO 不提供；深链 MKT-10 |
| 复核决策/终止 | RUN/SEC | AUTO 不提供；深链 RUN-02/04 |

规则：菜单隐藏不作为授权；所有深链与动作由 PEP 判定；对象级 404 不泄露存在性。AUTO 值班只能执行 G3 和只读，不得修改订阅/池/运行。

## 8. 演示脚本（6 步）

| 步 | 路由 | 角色 | 演示内容 | 截图 |
|---|---|---|---|---|
| 1 | `#/dispatches` | AUTO 值班 | 队列总览、派发状态、池徽标、RUN 深链 | `01` |
| 2 | `#/dispatches?tab=queue` → 取消 | AUTO 值班 | QUEUED 位次/TTL → 取消 → CANCELLED 无 TaskRun | `02`、`07` |
| 3 | `#/dispatches?tab=rejected` → 重试 | AUTO 值班 | 原 r2 → 当前 r3；重新候选；新 TaskRun | `03`、`08` |
| 4 | `#/dispatches?tab=deadletter` → 重放 | AUTO 值班 | 死信、原 eventId、保留期 → 重放 | `04`、`09` |
| 5 | 打开派发详情 | AUTO 值班 | dispatchDecision / CAND_* / 容量快照；同一组件嵌入 RUN-02 | `05`、`13` |
| 6 | `#/scheduler` | AUTO 值班 | 健康/告警/实例/跨订阅/触发拒绝 | `10`、`11` |

原型“自检”验证 15 项前端逻辑；不是后端/验收证据。

## 9. 错误与恢复

| 错误 | 文案 | 恢复 |
|---|---|---|
| `DISPATCH_NOT_CANCELLABLE` | 仅排队中的记录可取消 | 刷新查看最新状态 |
| `DISPATCH_NOT_RETRYABLE` | 仅拒绝/死信可重试；重复/跳过需重新触发 | 检查状态/原因 |
| `DISPATCH_NOT_REPLAYABLE` | 仅未重放的死信可重放 | 刷新；检查能力 |
| `SUB_NOT_ACTIVE` | 订阅非 ACTIVE，重试/重放被拒绝 | 去 MKT-10 恢复 |
| `SUB_TRIGGER_REJECTED` | 触发被拒（子原因可见） | 恢复订阅/P0/触发开关/限流 |
| `EVT_NO_CANDIDATE` | 无候选（`CAND_*`） | 等待容量/运维扩容 |
| `EVT_QUEUE_TTL_EXCEEDED` | 排队超时已拒绝 | 容量恢复后重试 |
| `SCHEDULER_DOWN` | 调度器不可用 | 等待恢复；不盲重试 |
| 回执未知 | 操作结果未知 | 按 dispatchKey/requestId 对账；不重复提交 |

## 10. 快捷键与可访问性

- 原生 button/input/select；表格行可键盘聚焦；`/` 聚焦搜索（原型）；ESC 关闭抽屉/弹窗。
- 状态/错误不只靠颜色；关键文本 ≥11px；表格横向滚动不隐藏状态列。
- 危险操作二次确认；禁用按钮给原因；弹窗初始焦点在取消/关闭，避免误触。

## 11. NOT RUN

- **NOT RUN**：未联调 API；未验证真实 G3 回执/幂等/并发；未压测；未跨浏览器/移动端验证。
- 待验证：派发读 API、G3 Action 注册、dispatchKey 谱系、重试配额口径、死信重放 payload 语义。
- 本规格未经 Human 签署，不构成冻结设计基线。



