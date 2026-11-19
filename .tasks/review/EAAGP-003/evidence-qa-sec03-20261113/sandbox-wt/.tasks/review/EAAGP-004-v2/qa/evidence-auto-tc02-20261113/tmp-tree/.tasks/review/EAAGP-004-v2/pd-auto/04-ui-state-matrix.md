# AUTO 模块 UI 状态矩阵（返工版 v3）

- 文档状态：`draft-for-human-review`
- 模块：T4-AUTO（调度队列 / 调度器健康 / G3 操作）
- 依据：[adopted-decisions.md](../decisions/adopted-decisions.md) A4/G3/G6；[pd-auto-design-review-v2.md](./pd-auto-design-review-v2.md) N-1/N-2；v3.1 §9.2 页面通用状态
- 页面：[01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md)；交互：[05-interaction-spec.md](./05-interaction-spec.md)
- 原型复现：[prototype/auto-console.html](./prototype/auto-console.html) 演示条“状态”下拉与 `?shot=`；截图 [07-screenshot-evidence.md](./07-screenshot-evidence.md)

## 1. 状态表达统一规则

| 状态 | 视觉 | 文案要求 | 允许动作 | 禁止表现 |
|---|---|---|---|---|
| S-N 正常 | 白底卡片/表格，状态 pill | 显示数据时间/asOf 与事实来源 | 全部合法操作 | 占位数据冒充真实；无来源结论 |
| S-E 空 | 虚线容器 + 图形 + 标题 + 解释 | “没有…/尚未…” + 原因 + 下一步 | 查看全部/返回 | 显示为 0 指标/错误；把无权限伪装为空 |
| S-L 加载 | 与最终布局一致的骨架 | “读取派发记录…” | 等待/返回 | 显示 0 条或旧值 |
| S-X 错误 | 错误面板 | 业务解释 + 错误码 + requestId + 重试 | 重试/复制/返回 | 错误伪装空数据；暴露堆栈 |
| S-D 无权限 | 403 面板 | 缺少的 Action；对象级 404 | 返回/申请授权 | 暴露记录/订阅存在性 |
| S-C 冲突 | 横幅/内联面板 | 对象、旧/新状态、是否产生副作用 | 刷新、基于最新状态重试 | 静默覆盖；重复操作 |
| S-S STALE | 琥珀横幅 + 最后观测 | 哪类数据过旧、影响哪些操作 | 刷新、只读查看 | 用旧状态执行 G3；显示为当前事实 |
| S-U UNKNOWN | 琥珀/红横幅 + 问号 | 缺哪类权威回执、最后观测、如何对账 | 只读刷新/对账 | 显示绿色健康；盲重试 |
| **S-CAP 能力不支持** | 琥珀横幅 + 禁用按钮 + 原因 | 缺少的能力/未开通 | 返回/联系运维 | 隐藏原因；假装可操作 |
| **S-PART 部分降级** | 琥珀横幅，保留可用区域 | 哪个依赖失败、哪些区域/操作不可用 | 可用区域继续、刷新 | 整页报错；把降级当正常 |
| **S-ACC 已受理未生效** | 蓝色/琥珀 pill + 说明 | 已受理/派发 ≠ 执行完成/生效 | 查看详情/深链 | 显示为完成/成功 |

> 状态必须“文本 + 颜色 + 符号”三重表达（REQ-UI-006）。S-CAP/S-PART/S-ACC 为评审 N-1 新增。

## 2. 总矩阵（页面 × 通用状态）

| 页面 | N | E | L | X | D | C | S | U | CAP | PART | ACC |
|---|---|---|---|---|---|---|---|---|---|---|---|
| AUTO-01 调度队列 | 统计+分栏+表格 | 无派发记录 + 查看全部 | 骨架 | 读取失败+retry | 403 | 记录已被处理/终态 409 | 调度器/队列状态过旧 | 调度器 DOWN/回执未知 | 死信重放未开通 | FLT 候选接口降级 | 派发中/已派发未完成 |
| AUTO-03 派发详情抽屉 | 分区完整 | 记录不存在 → 404 | 抽屉骨架 | 读取失败 | 403/404 | 状态已变 → 刷新 | 决策/池状态过旧 | Task 映射未知 | 操作不支持 | 决策卡不可用、其余可读 | 已派发/待执行 |
| AUTO-02 调度器健康 | 健康+指标+实例 | 无实例/无数据 | 骨架 | 读取失败 | 403 | 指标版本冲突 | asOf 过旧 | 调度器不可达 | 某指标能力不支持 | 部分指标缺失 | 指标计算中/受理中 |
| AUTO-C01 决策卡（RUN-02） | 完整 | 无决策 → 不显示/说明 | 卡片骨架 | 读取失败 | 无权 → 卡片降级 | 决策数据版本冲突 | decidedAt 过旧 | 候选未知 | — | 部分候选不可判定 | — |
| AUTO-C02 子区（MKT-10） | 完整 | 无派发 → 说明 | 卡片骨架 | 读取失败 | 无权 → 隐藏/说明 | revision 变化 | 指标过旧 | 调度数据不可用 | — | AUTO 部分不可用 | — |
| M01/M02/M03 | 表单可提交 | — | 提交中禁用 | 提交失败保留弹窗 | 403/按钮禁用 | 终态/已处理 409 | revision/状态变化 | 回执未知 | 能力未开通 | — | 已受理处理中 |

## 3. AUTO 专有状态（派发记录）

| 状态 | 触发 | 视觉/文案 | 允许动作 | 禁止表现 |
|---|---|---|---|---|
| QUEUED 排队中 | 无容量/无候选/池暂停，未超 TTL | `排队中` + 位次 + TTL；池 `PAUSED` 显示「TTL 冻结」 | 详情、取消（QUEUED） | 静默丢弃；显示为已派发；PAUSED 仍走 TTL 超时 |
| DISPATCHING 派发中 | 调度器持租约、尚未建 Task | `派发中` + 租约至 | 详情 | 显示已完成；重复派发 |
| DISPATCHED 已派发 | 已建 Task/TaskRun | `已派发` + RUN 只读状态 | 详情、深链 RUN-02 | 把派发写成执行完成/成功 |
| REJECTED 已拒绝 | TTL/无候选/池不可用/配额 | `已拒绝` + `EVT_*` | 详情、重试（非重复/跳过；池 DRAINING/CLOSED 不可重试） | 静默丢弃；无原因 |
| SKIPPED 已跳过 | required 输入缺失 | `已跳过` + `EVT_INPUT_MISSING` | 详情；需重新触发/修复输入 | 计为失败重试；静默忽略 |
| DUPLICATE 重复 | 同 dispatchKey 二次投递 | `重复` + 原 dispatchKey | 详情、打开原记录 | 新建 Task；显示失败 |
| CANCELLED 已取消 | 人工取消/订阅停止 | `已取消` + 操作者/原因 | 详情 | 产生 TaskRun；可再次取消 |
| DEAD_LETTER 死信 | 重试耗尽 | `死信 · 重试耗尽` + 原 eventId | 详情、死信重放（**不可关闭**） | 自动重放；重复重放；关闭/删除死信 |

**池状态对排队项（AUTO-R2 / P11 §3.1）**

| 池状态 | QUEUED 行为 | 错误码 | 运行中 |
|---|---|---|---|
| ACTIVE | 正常派发；若曾冻结，恢复 TTL 计时（有效 TTL = queueTtlMs + 冻结时长） | — | 继续 |
| PAUSED | 保留 QUEUED，冻结 TTL（`ttlPausedAt`）；不计 no-capacity；恢复后继续；超过 `maxPauseHoldMs`（默认 24h，可配 1h–7d）→ REJECTED | `EVT_POOL_PAUSED_TIMEOUT` | 继续（不终止） |
| DRAINING | 排队项立即 REJECTED；payload 保留 30 天供重放；可恢复 ACTIVE | `EVT_POOL_DRAINING` | 继续（不终止） |
| CLOSED | 排队项立即 REJECTED + 告警；通知订阅 owner/平台运维 | `EVT_POOL_CLOSED` | 继续（不自动终止） |

**尝试模型（AUTO-R1 / P2 §3.4）**：`dispatchKey` 表触发事件；执行尝试写入 `market_dispatch_attempt`，`attemptKey=digest(lineageId, dispatchKey, attemptNo, runKind)`，`lineageId=subscriptionId`，`runKind=DISPATCH|RETRY|REPLAY`；`RETRY/REPLAY` 同 dispatchKey、`attemptNo+1`、使用当前 ACTIVE revision。队列按 dispatchKey 展示，attempt 历史在抽屉中展示。

**工具执行状态与重试分类（TC-AUTO-01/02）**

| toolState（FLT 工具事件） | 判定 | 自动重试 | 人工重试 | 重放 | UI |
|---|---|---|---|---|---|
| `NOT_INVOKED` | 无 STARTED，工具未执行 | ✓，最多 3 次 | ✓ | — | 可显示“重试” |
| `INVOKED` | 有 FINISHED（成功/失败） | ✗ | ✗ | ✗ | “不自动重试（工具已执行）” |
| `INVOKED_RESULT_UNKNOWN` | 有 STARTED、无 FINISHED/结果未知 | ✗ | ✗ | ✗ | “结果待核实 · 永不重试/重放” |

- 自动重试上限 **3 次（不含首次派发；`attemptNo ≤4`）**；每次新 attempt + 新 TaskRun；重试/重放同 dispatchKey，不新增 dispatch 行。
- 工具已执行（`INVOKED`）失败 → 死信/补偿，不自动重试；**结果待核实** → 死信只读，永不重试/重放。
- 池状态/TTL/配额/输入/订阅非 ACTIVE 拒绝均不自动重试（见 §3/§6）。
- 死信不可关闭，仅非结果待核实死信可人工重放。

**G6**：队列没有“成功/完成”状态；执行完成、复核生效、投递在 RUN/MKT 表达，AUTO 只显示 RUN 只读摘要。**死信不可关闭（N12/P9）**：只读保留；非“结果待核实”死信唯一处置为重放，“结果待核实”永不重试/重放，仅人工核实/补偿。

## 4. 调度器健康状态

| 状态 | 触发 | 表现 | 动作 |
|---|---|---|---|
| HEALTHY | 心跳正常、指标低于阈值 | 绿色 `HEALTHY` + 正常指标 | 全部只读、可去队列 |
| DEGRADED | 延迟/拒绝率/队列深度超阈值 | 琥珀 `DEGRADED` + 告警列表 | 只读；建议去队列观察 |
| DOWN / UNKNOWN | 心跳丢失、单写租约不可用 | 红色 `DOWN/UNKNOWN`；队列只读 | 不执行 G3；等待恢复/对账 |
| STANDBY | 备实例 | 灰色 `STANDBY` | 只读 |
| S-PART | 某指标/依赖接口不可用 | 保留其他指标；缺失项“未知” | 刷新/查看依赖 |
| S-S | `asOf` 过旧 | 琥珀横幅 + 最后观测 | 刷新；G3 禁用 |
| S-CAP | 指标不支持/未启用 | “能力不支持” + 原因 | 联系运维 |

## 5. G3 操作状态矩阵

| 操作 | 允许状态 | 订阅要求 | 进行中 | 成功 | 失败/冲突 |
|---|---|---|---|---|---|
| 取消排队 | QUEUED | 不涉及 revision | 按钮禁用/提交中 | CANCELLED，无 TaskRun，审计 | 非 QUEUED → `DISPATCH_NOT_CANCELLABLE`；已处理 409 |
| 重试 | REJECTED 且 `toolState=NOT_INVOKED`（不含死信；已执行/结果待核实/池/TTL/配额/输入不重试） | **当前 ACTIVE revision**；非 ACTIVE 拒绝；最多 3 次（attemptNo≤4） | 按钮禁用；“重新候选判定中” | **同 dispatchKey** + `attemptNo+1` + 新 `market_dispatch_attempt`（`runKind=RETRY`、`lineageId=subscriptionId`）+ 新 TaskRun；再判定结果可能 REJECTED | `DISPATCH_NOT_RETRYABLE`、`SUB_NOT_ACTIVE`、无候选 `EVT_NO_CANDIDATE`、回执未知 |
| 死信重放 | 仅死信、未重放且**非结果待核实** | **当前 ACTIVE revision**；非 ACTIVE 拒绝 | 按钮禁用 | **同 dispatchKey** + `attemptNo+1` + 新 attempt（`runKind=REPLAY`、保留原 eventId）+ 新 TaskRun | `DISPATCH_NOT_REPLAYABLE`、已重放、结果待核实、能力不支持 |
| 手动触发 | — | — | — | **一期不开放（G1）** | — |
| P0 准入 | — | — | — | **一期不开放（G2）** | 服务端拒绝 `SUB_PRIORITY_NOT_ALLOWED`（不使用其他 P0 变体） |

## 6. 错误码 → UI 映射（L-4 修正）

| 场景 | 错误码 | HTTP（建议） | 页面表现 | 恢复 |
|---|---|---|---|---|
| 触发被拒 | `SUB_TRIGGER_REJECTED`（子原因 `SUBSCRIPTION_NOT_ACTIVE` / `TRIGGER_DISABLED` / `RATE_LIMITED`） | 409/429 | 健康页“触发接入拒绝”；不生成派发记录 | 恢复订阅/开启触发/稍后重试 |
| P0 优先级 | `SUB_PRIORITY_NOT_ALLOWED`（一期 P0 不开放；无其他 P0 变体） | 400 | 触发/提交被拒；健康页触发拒绝可见 | 改用 P1～P3；P1 再议 |
| 订阅非 ACTIVE | `SUB_NOT_ACTIVE` | 403 | 重试/重放禁用并说明 | 去 MKT-10 恢复 |
| 配额 | `SUB_QUOTA_EXCEEDED` | 429 | 拒绝 + 告警 | 调整配额（新 revision） |
| 无候选 | `EVT_NO_CANDIDATE` | 409/202 | 拒绝/排队 + `CAND_*` 原因 | 等待容量/运维扩容 |
| 容量饱和 | `EVT_CAPACITY_SATURATED` | 202 | 排队 + 健康告警 | 扩容/等待 |
| 队列 TTL | `EVT_QUEUE_TTL_EXCEEDED` | 503 | 拒绝 + 原因 + 审计 | 容量恢复后重新触发；不重试 |
| 执行前失败（可重试） | `EVT_DISPATCH_FAILED` / `EVT_NODE_LOST`（STARTED 前）/ `EVT_DISPATCH_LEASE_EXPIRED` / `EVT_CANDIDATE_RACE` | 409/503 | 拒绝 + 重试入口（最多 3 次） | 自动重试/人工重试（工具未执行） |
| 结果待核实 | `EVT_RESULT_UNVERIFIED`（`INVOKED_RESULT_UNKNOWN`） | — | 死信只读“结果待核实”；无重试/重放 | 人工核实/补偿 |
| 工具已执行失败 | `EVT_TOOL_FAILED` / `EVT_RUN_FAILED`（`INVOKED`） | — | 死信/补偿；不自动重试 | 人工补偿或重新触发 |
| 池 PAUSED 超时 | `EVT_POOL_PAUSED_TIMEOUT` | 409 | 拒绝 + `statusReason=POOL_PAUSED_TIMEOUT` + 告警 | 池恢复/重新触发；不无限悬挂 |
| 池 DRAINING | `EVT_POOL_DRAINING` | 409 | 排队项立即 REJECTED；payload 保留 30 天 | 池恢复 ACTIVE 后重新触发/重放 |
| 池 CLOSED | `EVT_POOL_CLOSED` | 409 | 排队项立即 REJECTED + 告警 | 不可恢复；改绑/新建订阅 |
| 池不存在/不兼容 | `EVT_POOL_NOT_FOUND` / `EVT_POOL_INCOMPATIBLE` | 409 | 拒绝；池徽标深链 | 去 FLT-P02 |
| 调度器不可用 | `SCHEDULER_DOWN` | 503 | 健康 DOWN；队列只读 | 等待恢复 |
| 重复触发 | `SUB_DUPLICATE_TRIGGER` | 200/409 | DUPLICATE 行 + 原 dispatchKey | 打开原记录 |
| 输入缺失 | `EVT_INPUT_MISSING` | 200/409 | SKIPPED 行 | 修复输入后重新触发 |
| 取消不允许 | `DISPATCH_NOT_CANCELLABLE` | 409 | 弹窗错误/按钮禁用 | 刷新 |
| 重试不允许 | `DISPATCH_NOT_RETRYABLE` | 409 | 弹窗错误/按钮禁用 | 刷新 |
| 重放不允许 | `DISPATCH_NOT_REPLAYABLE` | 409 | 弹窗错误/按钮禁用 | 刷新 |
| 回执未知 | — | — | S-UNKNOWN + requestId | 按 dispatchKey 对账 |

**候选原因码统一为 `CAND_*`**：`CAND_TENANT_MISMATCH`、`CAND_NOT_REGISTERED`、`CAND_RESOURCE_SUSPENDED`、`CAND_RESOURCE_REVOKED`、`CAND_ATTESTATION_MISSING`、`CAND_ATTESTATION_EXPIRED`、`CAND_TAGS_MISMATCH`、`CAND_RUNTIME_INCOMPATIBLE`、`CAND_HEARTBEAT_STALE`、`CAND_DRIFT`、`CAND_ASSIGNMENT_NOT_READY`、`CAND_ACCEPT_NEW_TASKS_FALSE`、`CAND_CAPACITY_FULL`、`CAND_COMPLIANCE_DENIED`、`CAND_UNKNOWN`。

**池状态拒绝码 `EVT_POOL_*` 与候选码 `CAND_*` 分开**：池状态（PAUSED/DRAINING/CLOSED）导致的排队项拒绝使用 `EVT_POOL_*`；资源/容量候选过滤使用 `CAND_*`，两者不得混用。

## 7. 原型状态复现

| 状态 | 复现方式 | 截图 |
|---|---|---|
| 正常 | 默认 | `01`、`10` |
| 空 | 状态：空数据 / `?shot=state-empty` | `15-state-empty.png` |
| 加载 | `?shot=state-loading` | `16-state-loading.png` |
| 错误 | `?shot=state-error` | `17-state-error.png` |
| 无权限 | 角色=受限 + `?shot=state-denied` | `18-state-denied.png` |
| 部分降级 | `?shot=state-partial` | `19-state-partial.png` |
| STALE | `?shot=state-stale` | `20-state-stale.png` |
| UNKNOWN/DOWN | `?shot=state-unknown` | `21-state-unknown-down.png` |
| 能力不支持 | `?shot=state-capability` | `22-state-capability.png` |
| 冲突 | 状态下拉“冲突” | 未单独截图（可用原型复现） |
| 专有状态 | `?shot=queue-queued/rejected/deadletter`、`?shot=dispatch-detail-*` | `02`–`06` |
| 自检 | `?shot=selftest` | `23-selftest.png` |

## 8. 走查判定标准

1. 任一页面在 8 类通用状态 + S-CAP/S-PART/S-ACC 下有明确文案、符号/颜色与可执行动作。
2. 空、错误、无权限可区分；隐藏对象不能通过计数/分页/错误文案推断存在性。
3. QUEUED 显示位次/TTL；REJECTED/SKIPPED/DUPLICATE 有明确原因；不静默丢弃。
4. 派发状态不写成“成功/完成”；执行事实只来自 RUN 只读深链（G6）。
5. G3 操作在非允许状态/无权限/订阅非 ACTIVE 时禁用并给原因；重试/重放使用当前 ACTIVE revision。
6. 重试/重放都会重新做候选判定；`CAND_*` 为最新结果。
7. 部分降级不整页报错；取消仍可用，重试/重放禁用。
8. STALE/UNKNOWN 下禁止 G3 操作；不显示绿色健康。
9. 池只读：无新建/暂停/排空/关闭入口，只有徽标 + 深链。

## 9. 追溯

| 状态/规则 | 依据 |
|---|---|
| 页面通用状态 + S-CAP/S-PART/S-ACC | v3.1 §9.2、评审 N-1 |
| QUEUED 位次/TTL、不静默丢弃 | AS-INV-05、PR-29、OQ-34 |
| 派发状态机 | 调度契约 §3/§7、C3 |
| G3 取消/重试/重放 | G3、C3、订阅契约 §9 |
| 当前 ACTIVE revision | A2/E2/G3 |
| `CAND_*` / `SUB_TRIGGER_REJECTED` | L-4、joint-check-sec-flt §5.3 |
| 无成功标签 | G6 |
| 手动触发/P0 不开放 | G1/G2 |
| 池只读 | A4、FLT-D1/D3 |

## 10. NOT RUN / 待验证

- **NOT RUN**：未联调 API；未验证真实取消/重试/重放回执、候选判定、并发冲突；未做压测/跨浏览器/移动端验证。
- 待验证：派发队列/健康读 API、G3 Action 注册、dispatchKey 谱系、复核/执行状态与 RUN 的映射。
- 本矩阵未经 Human 签署，不构成冻结设计基线。



