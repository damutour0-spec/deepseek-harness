# AUTO 模块 Design Handoff（返工版 v3）

- 文档状态：`draft-for-human-review`（待 Architect/SEC/Manager 联合校验；不构成实施授权）
- 模块：T4-AUTO（调度队列 / 调度器健康 / G3 操作 / 嵌入组件）
- 依据：[adopted-decisions.md](../decisions/adopted-decisions.md) A2/A4/A6/G1/G2/G3/G6；[scheduling-and-capacity.md](../architect/scheduling-and-capacity.md)；[automation-subscription-contract.md](../architect/automation-subscription-contract.md)；[joint-check-sec-flt.md](../architect/joint-check-sec-flt.md)（`CAND_*`、dispatchDecision v1.1）
- 设计输入：[01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md)、[02-wireframe.md](./02-wireframe.md)、[03-high-fidelity-ui.md](./03-high-fidelity-ui.md)、[04-ui-state-matrix.md](./04-ui-state-matrix.md)、[05-interaction-spec.md](./05-interaction-spec.md)
- 原型：[prototype/auto-console.html](./prototype/auto-console.html)

> 所有 API/Action 为**建议映射**；不是已批准接口。Action 以 SEC 注册表为准；路径前缀由 Architect/Manager 收口。

## 1. 交付范围

| 交付 | 类型 | 归属 |
|---|---|---|
| AUTO-01 调度队列 | 页面 `/runtime/dispatches` | AUTO |
| AUTO-02 调度器健康 | 页面 `/runtime/scheduler` | AUTO |
| AUTO-03 派发详情 | 抽屉 `/runtime/dispatches/:dispatchKey` | AUTO |
| AUTO-M01/M02/M03 | 取消/重试/死信重放确认 | AUTO |
| AUTO-C01 调度决策卡 | 嵌入 RUN-02 | AUTO 提供组件规格，RUN 宿主 |
| AUTO-C02 订阅调度运行态子区 | 嵌入 MKT-10 | AUTO 提供组件规格，MKT 宿主 |
| AUTO-C03 池状态徽标 | 深链 FLT-P02 | FLT 提供状态，AUTO 只读 |

**明确删除**：原 AUTO-P01～P09；原 M01～M05（旧：停用订阅/终止运行/手动触发/池 DRAINING/复核决策）已删除（A4/G1）。新 M01/M02/M03 仅指 G3 的取消/重试/死信重放。订阅 → MKT-09/10/11；池 → FLT-P01/P02；运行/复核 → RUN-01～04。

## 2. 读模型

### 2.1 DispatchRecord（`market_trigger_dispatch` 投影）

| 字段 | 类型 | 说明 | 页面 |
|---|---|---|---|
| dispatchKey | string | 主键；幂等去重 | 全部 |
| subscriptionId | string | 订阅 | 全部 |
| subscriptionRevision | string | 原派发 revision（历史注记；权威 revision 在 attempt 表，不随重试改写） | 队列/抽屉 |
| currentActiveRevision | string | 当前 ACTIVE revision（由订阅投影） | 队列/抽屉/重试弹窗 |
| lineageId | string | 跨 revision 不变的谱系 ID；一期 = subscriptionId | 全部/attempt |
| attemptNo | int | 当前尝试序号；重试/重放 +1 | 队列/抽屉 |
| attemptKey / runKind | string | `attemptKey=digest(lineageId, dispatchKey, attemptNo, runKind)`；runKind=DISPATCH/RETRY/REPLAY | 抽屉 |
| attemptList[] | array | `{attemptNo, runKind, attemptKey, revision, status, taskId, at}` 执行尝试历史 | 抽屉 |
| toolState | `NOT_INVOKED` / `INVOKED` / `INVOKED_RESULT_UNKNOWN` | FLT 工具事件推导；决定能否重试 | 队列/抽屉/M02 |
| resultVerification | `NOT_VERIFIED` / `UNKNOWN` | 结果是否待核实；`UNKNOWN` 永不重试/重放 | 队列/抽屉/M02/M03 |
| retryCount / maxRetries | int / 3 | 已自动重试次数与上限（attemptNo≤4） | 队列/抽屉 |
| retryClass | enum | `AUTO_RETRY` / `NO_RETRY_INVOKED` / `NO_RETRY_RESULT_UNKNOWN` / `NO_RETRY_POOL` / `RETRY_LIMIT` | 队列/抽屉/M02 |
| triggerType | SCHEDULE/API | 一期范围（OQ-32） | 队列/抽屉 |
| fireAt / bucket | timestamp/string | 触发时间与去重桶 | 抽屉 |
| priority | P1/P2/P3 | 一期不开放 P0（G2） | 抽屉 |
| status | QUEUED/DISPATCHING/DISPATCHED/REJECTED/SKIPPED/DUPLICATE/CANCELLED | 派发状态（不含“成功”） | 队列/抽屉 |
| lastError | `{code, detail}` | `EVT_*`/`SUB_*`/`EVT_POOL_*` | 队列/抽屉 |
| queue | `{pos,depth,maxDepth,ttlLeft,ttlTotal,ttlPausedAt,pausedTotalMs}` | QUEUED 位次/TTL；PAUSED 冻结字段 | 队列/抽屉 |
| lease | `{owner,expiresAt,state}` | DISPATCHING 单写租约 | 抽屉 |
| poolId / poolStatus | string | 池只读；状态来源 FLT | 队列/抽屉 |
| taskId / runId | string/null | 有 Task 才显示；RUN 权威 | 队列/抽屉 |
| dispatchDecision | object/null | v1.1；见 §2.2 | 抽屉 / C01 |
| deadLetter | `{id,originalEventId,retentionUntil,attempts,replayed,replayedAttempt}` | 死信；不可关闭，仅重放 | 队列/抽屉/M03 |
| cancel | `{by,at,reason,note}` | 取消事实 | 抽屉 |
| createdAt/updatedAt | timestamp | 事实时间 | 全部 |

### 2.2 DispatchDecision（v1.1）

| 字段 | 说明 |
|---|---|
| schemaVersion | `eaagp.dispatch-decision/v1.1` |
| dispatchKey / subscriptionId / poolId / poolRevision | 关联 |
| policy | `LOAD_AWARE@1` |
| considered[] | `resourceId, member, eligible, checks[{code,ok,detail}], exclusionCodes[CAND_*], score, utilization, globalActiveRuns, resourceMaxConcurrent` |
| selected | 选中 resourceId / null |
| capacitySnapshot | `{activeRuns, effectiveCapacity, queueDepth, reservedForSession, headroomRatio, asOf}` |
| decidedAt | 决策时间 |

### 2.3 SchedulerHealth

| 字段 | 说明 |
|---|---|
| status | HEALTHY/DEGRADED/DOWN |
| asOf | 指标时间（过旧 → S-STALE） |
| instances[] | `{id, role(primary/standby), status, heartbeatAge, lastTickAt, version, lease{state,expiresAt}}` |
| metrics | `queueDepth/maxQueueDepth, queueWaitP95, dispatchLatencyP95, missedSchedules, leaseResets, noCapacityRejectionRate, quotaRejectionRate, duplicateRate, skipRate, deadLetters, throughput` |
| alerts[] | `{level, title, detail, at, target}` |
| subQueue[] | 跨订阅：`{subscriptionId, revision, queueDepth, quotaUsage, rejectionRate, alert}` |
| triggerRejects[] | `{at, subscriptionId, triggerType, code, reason, auditRef}` |

### 2.4 页面/组件字段映射

| 页面/组件 | 字段 |
|---|---|
| AUTO-01 统计/分栏 | status 计数（QUEUED/DISPATCHING/DISPATCHED/REJECTED+SKIPPED/deadLetter/DUPLICATE/CANCELLED） |
| AUTO-01 表格 | dispatchKey、订阅/当前 revision、触发、状态/attemptNo、池徽标、taskId/RUN 状态、位次/TTL、操作 |
| AUTO-03 抽屉 | 全部 DispatchRecord + decision + run 只读 + deadLetter + lineage + audit |
| AUTO-02 | SchedulerHealth 全字段 |
| C01 | dispatchDecision 摘要；无决策显示说明 |
| C02 | 订阅当前 revision、queueDepth、quotaUsage、最近派发、24h 派发/拒绝/死信/取消 |
| C03 | poolId + status + asOf |

## 3. 页面操作 → API / Action（建议）

| # | 操作 | 页面 | 建议 API | 建议 Action | 幂等/并发 |
|---|---|---|---|---|---|
| D-01 | 队列列表 | AUTO-01 | `GET /api/v1/market/automation-dispatches?status&subscriptionId&triggerType&poolId&from&to&cursor` | `mkt.automation.dispatch.read` | 只读 |
| D-02 | 派发详情 | AUTO-03 | `GET .../automation-dispatches/{dispatchKey}` | `mkt.automation.dispatch.read` | 只读 |
| D-03 | 取消排队 | M01 | `POST .../automation-dispatches/{dispatchKey}/cancel` | `mkt.automation.dispatch.cancel` | 幂等键/CAS；仅 QUEUED |
| D-04 | 重试 | M02 | `POST .../automation-dispatches/{dispatchKey}/retry` | `mkt.automation.dispatch.retry` | 幂等；仅 NOT_INVOKED；同 dispatchKey、attemptNo+1、新 attempt、当前 ACTIVE revision、≤3 次 |
| D-05 | 死信重放 | M03 | `POST .../automation-dispatches/{dispatchKey}/replay-dead-letter` | `mkt.automation.dispatch.replay` | 幂等；同 dispatchKey、attemptNo+1、新 attempt(REPLAY)；仅死信且非结果待核实 |
| D-06 | 调度器健康 | AUTO-02 | `GET /api/v1/market/scheduler/health` | `mkt.automation.dispatch.read` | 只读；asOf |
| D-07 | 调度器实例 | AUTO-02 | `GET .../scheduler/instances` | 同上 | 只读 |
| D-08 | 跨订阅队列/配额 | AUTO-02 | `GET .../scheduler/subscription-queues` | 同上 | 只读；不返回无权订阅 |
| D-09 | 触发接入拒绝 | AUTO-02 | `GET .../scheduler/trigger-rejections` | 同上 | 只读 |
| D-10 | 池状态徽标 | 全部 | 复用 `GET /api/v1/market/pools/{poolId}`（FLT） | `mkt.pool.read` | 只读；asOf |
| D-11 | 运行详情深链 | 队列/抽屉 | `GET /api/v1/task-runs/{runId}`（RUN） | `run.run.read` | 只读 |
| D-12 | 订阅详情深链 | 队列/抽屉 | `GET /api/v1/market/automation-subscriptions/{id}`（MKT） | `mkt.automation.read` | 只读 |

> 路径前缀：AUTO 管理面建议 `/api/v1/market/*`（与现有契约一致）；是否迁到 `/api/v1/fleet/*` 或 `/automation/*` 由 Architect/Manager 收口（H-25）。G3 的 Action 名称需 SEC 注册（H-26）。

## 4. 权限矩阵

| Action（建议） | AUTO 值班 | 平台运维 | 审计员 | 业务负责人 | 说明 |
|---|---|---|---|---|---|
| `mkt.automation.dispatch.read` | ✓ | ✓ | ✓ | ✓（本租户） | 队列/健康/详情 |
| `mkt.automation.dispatch.cancel` | ✓ | — | — | — | 仅 QUEUED |
| `mkt.automation.dispatch.retry` | ✓ | — | — | — | REJECTED/死信；当前 ACTIVE |
| `mkt.automation.dispatch.replay` | ✓ | — | — | — | 仅死信 |
| `mkt.pool.read` | ✓ | ✓ | ✓ | — | 池徽标 |
| `mkt.pool.manage` | — | ✓（FLT） | — | — | AUTO 不提供 |
| `mkt.automation.manage` | — | — | — | ✓（MKT） | AUTO 不提供 |
| `run.run.read` / `mkt.automation.review` | — | — | ✓ / — | — | 深链 RUN；AUTO 不授予复核决策 |
| `sec.audit.read` | — | — | ✓ | — | 导出另需 `sec.audit.export` |

- AUTO 值班（G4 人员待定）只做调度值守：只读 + G3；不得审批、改订阅参数、写池、复核、终止运行。
- 菜单隐藏不是授权；深链与动作仍由 PEP 判定；对象级 404 不泄露存在性。

## 5. 状态与错误码映射

### 5.1 派发状态

`QUEUED → DISPATCHING → DISPATCHED`；`QUEUED → REJECTED/SKIPPED/DUPLICATE/CANCELLED`；`REJECTED` 可重试；死信可重放。派发状态不包含“成功/完成”；TaskRun 执行状态由 RUN 只读展示（G6）。重试/重放不新建 dispatch：同 `dispatchKey`、`attemptNo+1`、新 `market_dispatch_attempt`（`runKind=RETRY|REPLAY`、`lineageId=subscriptionId`），`attemptKey=digest(lineageId, dispatchKey, attemptNo, runKind)`。

### 5.2 错误码

| 场景 | 错误码 | UI |
|---|---|---|
| 触发被拒 | `SUB_TRIGGER_REJECTED`（子原因 `SUBSCRIPTION_NOT_ACTIVE`/`TRIGGER_DISABLED`/`RATE_LIMITED`） | 健康页触发拒绝表 |
| P0 优先级 | `SUB_PRIORITY_NOT_ALLOWED`（无其他 P0 变体） | 触发/提交被拒；健康页 |
| 订阅非 ACTIVE | `SUB_NOT_ACTIVE` | 重试/重放禁用 |
| 配额 | `SUB_QUOTA_EXCEEDED` | 拒绝 + 告警 |
| 无候选 | `EVT_NO_CANDIDATE` + `CAND_*` | 拒绝/排队 |
| 容量饱和 | `EVT_CAPACITY_SATURATED` | 排队 + 告警 |
| TTL | `EVT_QUEUE_TTL_EXCEEDED` | 拒绝 + 审计；不重试 |
| 执行前失败（可重试） | `EVT_DISPATCH_FAILED` / `EVT_NODE_LOST` / `EVT_DISPATCH_LEASE_EXPIRED` / `EVT_CANDIDATE_RACE` | 重试（仅 NOT_INVOKED；≤3 次） |
| 结果待核实 | `EVT_RESULT_UNVERIFIED`（`INVOKED_RESULT_UNKNOWN`） | 死信只读；无重试/重放 |
| 工具已执行失败 | `EVT_TOOL_FAILED` / `EVT_RUN_FAILED`（`INVOKED`） | 死信/补偿；不自动重试 |
| 池 PAUSED 超时 | `EVT_POOL_PAUSED_TIMEOUT` | 拒绝 + 告警；`ttlPausedAt` |
| 池 DRAINING | `EVT_POOL_DRAINING` | 排队项立即拒绝；payload 保留 30 天 |
| 池 CLOSED | `EVT_POOL_CLOSED` | 排队项立即拒绝 + 告警 |
| 池不存在/不兼容 | `EVT_POOL_NOT_FOUND` / `EVT_POOL_INCOMPATIBLE` | 拒绝；池深链 |
| 调度器 | `SCHEDULER_DOWN` | 健康 DOWN；队列只读 |
| 重复 | `SUB_DUPLICATE_TRIGGER` | DUPLICATE + 原记录 |
| 输入缺失 | `EVT_INPUT_MISSING` | SKIPPED |
| G3 不允许 | `DISPATCH_NOT_CANCELLABLE` / `DISPATCH_NOT_RETRYABLE` / `DISPATCH_NOT_REPLAYABLE` | 弹窗/按钮禁用 |

候选原因码统一为 `CAND_*`（详见 [04-ui-state-matrix.md](./04-ui-state-matrix.md) §6）；旧码已全部对齐（L-4）。**`CAND_*` 与 `EVT_POOL_*` 分开**：候选/容量过滤用 `CAND_*`，池状态拒绝用 `EVT_POOL_*`。

### 5.3 池状态对排队项（AUTO-R2 / P11 §3.1）

| 池状态 | QUEUED | 错误码 | 运行中 |
|---|---|---|---|
| ACTIVE | 正常；曾冻结则恢复计时（有效 TTL = queueTtlMs + 冻结时长） | — | 继续 |
| PAUSED | 保留 QUEUED、冻结 TTL（`ttlPausedAt`）；超 `maxPauseHoldMs` → REJECTED | `EVT_POOL_PAUSED_TIMEOUT` | 继续 |
| DRAINING | 立即 REJECTED；payload 保留 30 天 | `EVT_POOL_DRAINING` | 继续 |
| CLOSED | 立即 REJECTED + 告警 | `EVT_POOL_CLOSED` | 继续（不自动终止） |

## 6. G3 语义与幂等

| 操作 | 允许状态 | revision | 结果 | 幂等/审计 |
|---|---|---|---|---|
| 取消 | QUEUED | 不涉及 | CANCELLED，无 TaskRun | 幂等/CAS；审计 |
| 重试 | REJECTED 且 `toolState=NOT_INVOKED`（工具未执行）；已执行/结果待核实/池/TTL/配额/输入不可 | **当前 ACTIVE revision**，不得选旧；最多 3 次（attemptNo≤4） | **同 dispatchKey** + `attemptNo+1` + 新 `market_dispatch_attempt`（`runKind=RETRY`、`lineageId=subscriptionId`）+ 重新候选 + 新 TaskRun | 幂等键；审计 |
| 重放 | 死信、未重放且**非结果待核实** | **当前 ACTIVE revision** | **同 dispatchKey** + `attemptNo+1` + 新 attempt（`runKind=REPLAY`、保留原 eventId）+ 新 TaskRun | 幂等；审计 |
| 手动触发 | — | — | 一期不开放（G1） | — |
| P0 | — | — | 一期不开放（G2）；拒绝 `SUB_PRIORITY_NOT_ALLOWED` | — |

- 重试/重放必须重新调用 FLT 候选，不能复用上次候选/评分（`CAND_*` 最新）。
- **自动重试仅限 `toolState=NOT_INVOKED`（工具未执行）**；最多 3 次（attemptNo≤4），每次新 attempt + 新 TaskRun。
- **工具已执行（`INVOKED`）不自动重试**；**结果待核实（`INVOKED_RESULT_UNKNOWN`）永不重试/重放**，进死信人工核实。
- 若原派发 revision 与当前不同，界面显示 `r2 → r3`，并按当前 revision 执行；attempt 记录实际使用的 revision。
- RUN 只读深链；AUTO 不修改 TaskRun 执行事实。
- 补偿类死信不在 G3（OQ-SEC-07）；**死信不可关闭（N12/P9），仅可重放（结果待核实除外）**；其中 `INVOKED_RESULT_UNKNOWN`（结果待核实）**永不重试/重放**，仅人工核实/补偿。

## 7. 嵌入组件契约

### 7.1 AUTO-C01（RUN-02）

- 输入：`dispatchKey` 或 `taskId` → 读 `DispatchDecision`；只读。
- 展示：策略、池、容量快照、候选（`CAND_*`）、选中、decidedAt；深链 AUTO-03。
- 权限：`mkt.automation.dispatch.read`；无权限时卡片显示“无权查看决策详情”，RUN 其余内容保持。
- 刷新：随 RUN-02 读取；AUTO 不可用 → S-PART，不阻断 RUN 固定事实/时间线。
- 边界：宿主不修改组件数据；AUTO 不写 RUN 执行事实。

### 7.2 AUTO-C02（MKT-10）

- 输入：`subscriptionId` → 当前 ACTIVE revision、queueDepth、quotaUsage、最近派发、24h 派发/拒绝/死信/取消。
- 只读；参数修改走 MKT 新 revision（AS-INV-03）；运行期只允许 `trigger.enabled` 与暂停/恢复（MKT 页面）。
- 深链 AUTO-01；AUTO 不可用 → S-PART，MKT 订阅配置仍可展示。
- 不展示“成功”聚合标签（G6）。

### 7.3 AUTO-C03（池状态徽标）

- 输入：`poolId` → `{status, asOf}`（FLT）。
- 只读徽标 + 深链 FLT-P02；无池操作；`asOf` 过旧显示“状态未知”。
- 状态语义由 FLT 定义（FLT-D1/D3、N9）；AUTO 只消费。

## 8. 数据新鲜度/刷新

- 队列 15s 自动刷新；健康 30s；抽屉打开时重读。
- 所有读模型带 `asOf`；过旧 → S-STALE，G3 禁用。
- 调度器心跳丢失 → S-UNKNOWN/DOWN；队列只读。
- 池状态/候选/运行状态来自目标模块；AUTO 不缓存为权威。

## 9. 待 Architect/SEC/Manager 确认（Handoff Open Items）

| ID | 事项 | 影响 | 负责 |
|---|---|---|---|
| H-25 | 派发队列/详情/健康读 API 与路径前缀（`/api/v1/market/*` vs `/automation/*`） | 前端契约 | Architect |
| H-26 | G3 三个 Action 的 SEC 注册与命名（cancel/retry/replay） | 权限/按钮投影 | SEC |
| H-27 | 重试/重放 attempt 模型：同 dispatchKey、attemptNo+1、`market_dispatch_attempt`、`lineageId=subscriptionId`、`attemptKey`；切换点防重复派发 | G3 幂等 | Architect（P2 §3.4） |
| H-28 | 重试是否计入订阅配额；重试次数上限 | 配额/UI | Architect + MKT |
| H-29 | 死信重放的 payload/输入语义；死信不可关闭（N12/P9） | 重放行为 | Architect |
| H-30 | 派发记录/死信保留期与查询窗口 | 队列/审计 | Architect + SEC |
| H-31 | 调度器健康指标 API、阈值与 asOf 新鲜度 | 健康页 | Architect |
| H-32 | 嵌入组件在 RUN-02/MKT-10 的槽位、刷新与权限降级约定 | 跨模块 | RUN/MKT PD + Architect |
| H-33 | 池状态徽标 API/语义（PAUSED/DRAINING/CLOSED、asOf） | 只读徽标 | FLT + Architect（N9） |
| H-34 | G6 下游标签协调：COMPLETED（未复核）/已复核生效/投递成功/投递失败 | RUN/MKT 展示 | RUN + MKT PD |
| H-35 | AUTO 值班角色人员与 Action 授权（G4） | 权限 | Human/Manager |
| H-36 | 触发拒绝原因枚举（`SUB_TRIGGER_REJECTED` 子原因） | 健康页/错误码 | Architect + SEC |
| H-37 | 调度器单写租约/多实例的展示与告警阈值 | 健康页 | Architect |

## 10. 追溯

| 设计 | 采纳决策/契约 |
|---|---|
| 只保留队列/健康/G3 | A4 |
| 订阅/池/运行深链 | A2/A4/A6 |
| G3 取消/重试/重放 + 当前 ACTIVE revision + 重新候选 | G3、C3、FLT `CAND_*` |
| 无“成功”标签 | G6 |
| 手动触发/P0 不开放 | G1/G2 |
| 池只读徽标 | FLT-D1/D3、N1/N9 |
| `SUB_TRIGGER_REJECTED` / `CAND_*` | L-4、joint-check-sec-flt §5.3 |
| AUTO 值班只读 + G3 | G4/D3 |
| 嵌入组件 | AUTO 回复 A2/A4 |

## 11. NOT RUN

- **NOT RUN**：未联调 API；未创建表；未运行调度器；未验证 G3 真实幂等/并发/回执；未压测；未跨浏览器/移动端验证。
- 待验证：H-25～H-37；调度契约 §2 修订（复核时点）；RUN TaskRun 状态映射；池状态语义。
- 本 Handoff 未经 Human 签批，不得据此开始生产开发。



