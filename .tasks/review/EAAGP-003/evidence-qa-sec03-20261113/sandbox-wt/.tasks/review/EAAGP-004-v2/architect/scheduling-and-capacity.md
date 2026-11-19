# 调度与容量契约（Event 线）

- 文档状态：`proposed`（EAAGP-004-v2 阶段三技术契约草案；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：Decision Log `M-04`/`M-07`、`DD-24`、OQ-34（待决）；[automation-subscription-contract.md](./automation-subscription-contract.md)；[execution-pool-and-dsh-registration.md](./execution-pool-and-dsh-registration.md)；ADR-0005（Assignment 是调度最小权威单元）
- 上游事实：`governance/src/fleet-v1.ts`（TaskRun 流转/Assignment 校验）、`node-agent/node-agent.mjs` L566–597（节点轮询 DISPATCHING）、`governance/src/outbox.ts`、`governance/db/migration-v31-assignment-authority.sql`
- 效力：`proposed` 契约；容量指标为**建议目标**，未经实测，不宣称已达标。
- 补丁应用：2026-11-13 已应用 `final-round/` 的 P-RG-03/04/05、P-PQ-01～03、P-SB-05（文本级；仍为 `proposed`，见 `final-round/patch-application-2-report.md`）。

## 1. 调度目标与约束

**目标（按优先级）**

1. **正确性**：固定版本、固定租户/数据范围、不超容量、不重复扣配额、不静默丢弃。
2. **确定性**：同一触发 + 同一时刻的调度决策可复现、可审计（`dispatchDecision` 记录候选与原因）。
3. **公平性**：同池多订阅/多租户不饥饿；高优先级可抢占队列位置但不抢占运行中任务。
4. **可恢复**：调度器崩溃/重启不丢任务、不重复创建 Task。
5. **可解释**：无容量/拒绝时给用户明确状态与错误码。

**约束**

- 只调度到 `REGISTERED + attested + 兼容 + Assignment ready + accept_new_tasks` 的资源（ADR-0005、EP-INV-04）。
- 不绑定单客户端（M-04）；同一订阅的不同 TaskRun 可落到不同资源。
- 一期**不自动扩缩容**（OQ-34 建议）：扩容 = 运维添加资源/改标签；调度器只做排队/拒绝/告警。
- 运行中任务不因新调度决策被迁移/抢占（DD-24/PR-33）。

## 2. 触发到执行的总链路

```mermaid
sequenceDiagram
  participant TR as Trigger(SCHEDULE/API)
  participant SCH as Dispatcher
  participant Q as DispatchQueue(DB)
  participant RES as DSH Resource
  participant RUN as RUN域(Task/TaskRun)
  TR->>SCH: fire(triggerRef, payload, idempotencyKey)
  SCH->>SCH: 校验订阅ACTIVE/版本/配额/去重
  SCH->>Q: insert dispatchKey(QUEUED) [ON CONFLICT DO NOTHING]
  SCH->>SCH: 选池候选+评分+容量
  alt 有容量且可派发
    SCH->>RUN: 创建Task(mode=EVENT)+TaskRun(DISPATCHING)
    SCH->>Q: DISPATCHED + dispatchDecision
    RES->>RUN: 节点轮询领取，二次校验Assignment
    RES->>RUN: start/complete/fail + 证据
    opt PDP reviewHint=HIGH 或 reviewPolicy=ALWAYS
      RES->>RES: PEP 在首个外部副作用调用/投递处阻断（不发起外部调用）
      RES->>RUN: 建 ReviewGate + checkpoint；TaskRun→AWAITING_REVIEW（挂起）
      RUN-->>RES: 复核通过 → 重新门禁 + 重签 Lease + 按 payloadHash/effectKey 恢复
      RUN-->>RES: 驳回/超时未生效 → 不执行、不投递；TaskRun→TERMINATED
    end
  else 无容量或池不可派发
    SCH->>Q: 保持QUEUED，告警
    SCH->>SCH: TTL到期→REJECTED(EVT_NO_CAPACITY/EVT_POOL_*) + 审计
  end
```

**关键点**

- **去重发生在建 Task 之前**：`market_trigger_dispatch.dispatch_key` 唯一约束保证"至少一次投递、至多一次建 Task"。
- **冻结版本**：创建 Task 时由 RUN 域按 Assignment 派生并冻结 Release/Artifact/ContextSnapshot（ADR-0005 第 5 条）；MKT 不覆盖。
- **调度器不直接执行**：只创建 TaskRun 为 `DISPATCHING`，节点按 Assignment 轮询领取（现状协议），降低对节点改动。
- **复核闸门（副作用/生效前闸门）**：派发**不**因高风险而创建 `AWAITING_REVIEW`；`TaskRun` 正常进入 `RUNNING`。PDP 只给 `reviewHint`；PEP 在**第一个外部副作用工具调用或输出投递处**阻断：写 `ReviewGate` + `checkpoint`、`TaskRun → AWAITING_REVIEW`、释放槽位与 Lease（§3.4）。复核通过后按 `payloadHash` + `effectKey` 恢复被挂起动作（exactly-once）；驳回/超时未生效则**不执行、不投递**。**不设**"创建即待复核"的通用闸门；无法挂起恢复的工具按 PR-41 逐次审批（`reviewTiming=PRE_APPROVAL_ONLY`）。

## 3. 队列模型

```text
market_trigger_dispatch
  dispatch_key TEXT PK
  subscription_id TEXT NOT NULL
  trigger_type TEXT NOT NULL
  fire_at TIMESTAMPTZ NOT NULL
  priority TEXT NOT NULL          -- P0..P3
  status TEXT NOT NULL            -- QUEUED|DISPATCHING|DISPATCHED|AWAITING_REVIEW|REJECTED|SKIPPED|DUPLICATE|CANCELLED
  task_id TEXT
  run_id TEXT
  attempts INT NOT NULL DEFAULT 0
  last_error TEXT
  dispatch_decision JSONB
  created_at/updated_at
```

**入队规则**

1. 同一 `dispatchKey` 二次投递 → `ON CONFLICT DO NOTHING`，返回既有记录（`DUPLICATE`），不建 Task。
2. `fire_at` 由触发器决定；SCHEDULE 用计划时刻（可容忍时钟误差 ≤60s，超窗记为 `MISSED_SCHEDULE`，按 `catchUp` 配置）。
3. 优先级：订阅 `dispatchPolicy.priority`（P1/P2/P3）；**P0 一期不开放**——向导不提供、服务端 `400 SUB_PRIORITY_NOT_ALLOWED`（G2，OQ-A04 关闭）；P0 的开放条件与审批要求另定（二期）。
4. 队列最大深度：池级 `maxQueueDepth`、订阅级排队上限（建议 `maxConcurrency × 5`）；超出 → `REJECTED` + 告警（不静默）。
5. 队列 TTL：`queueTtlMs`（默认 15 分钟）；到期 → `REJECTED`（`EVT_QUEUE_TTL_EXCEEDED`），保留 payload 引用与审计。
6. **待复核不占队列**：`AWAITING_REVIEW` 的运行**不占**派发队列位与执行槽位，改记 `ReviewHold`（租户/池计数）；上限 `maxPendingReviews`（租户 100）/`2 × poolLogicalMax`（池）。超限 → 新派发 `REJECTED`（`EVT_REVIEW_BACKLOG_FULL`）+ 告警，**不静默排队、不自动通过**（H-1=A 已定；若改选 B/C 需按 P1 §5.1 改）。
7. **池状态对排队项（FLT 定义、AUTO 执行，N9）**：
   | 池状态 | 新派发 | 已 `QUEUED` 项 |
   |---|---|---|
   | `ACTIVE` | 允许 | 正常参与调度 |
   | `PAUSED` | 禁止 | **冻结**：保持 `QUEUED`、暂停 TTL 计时（`ttlPausedAt`）、告警；累计冻结超 `maxPauseHoldMs`（默认 24h）→ `REJECTED(EVT_POOL_PAUSED_TIMEOUT)` |
   | `DRAINING` | 禁止 | **立即 `REJECTED(EVT_POOL_DRAINING)`**（明确、不静默）；运行中继续 |
   | `CLOSED` | 禁止 | **立即 `REJECTED(EVT_POOL_CLOSED)`** + P1 告警；运行中**不自动终止** |
   - 池状态导致的终态只有 `REJECTED`；`CANCELLED` 只由取消排队/订阅停用产生。
   - 池状态**不** bump `revocationEpoch`、**不**下发终止请求（不是撤权）。
   - `AWAITING_REVIEW` 不在队列（P1），不受池状态影响。
   - 每次重试/恢复**必须重做候选判定**（`CAND_*`）；池内无候选时保持排队至 TTL，不因单个资源失败拒绝整项。

### 3.8 派发表硬规则（AUTO / TC-AUTO-01）

> 本节为 2026-11-13 补充（`decisions/task-cards-2026-11-13.md` TC-AUTO-01）；**不改表名、不新建 outbox/第二套调度器、不写执行池**。

**权限与租户（D-14）**：`automation-operator` 为**租户级**角色；`/dispatch`、`/retry`、`/replay`、`/tool-state`、`/ttl-sweep` 等变更端点一律从认证上下文取唯一/default tenant，**不得由请求体/查询参数自报**；跨租户对象按 404 处理；`ttl-sweep` 只扫描本租户 QUEUED。

**数据与幂等**

- 一次触发只产生一条 `market_trigger_dispatch`；`dispatch_key` 唯一（PK/UNIQUE），重复投递 `ON CONFLICT DO NOTHING` 并返回既有记录（`DUPLICATE`），**不建 Task**。
- 每次执行尝试一条 `market_dispatch_attempt`：
  ```text
  attempt_key TEXT PK              -- digest(lineage_id, dispatch_key, attempt_no, run_kind)
  dispatch_key TEXT NOT NULL       -- references market_trigger_dispatch(dispatch_key)
  lineage_id TEXT NOT NULL         -- 一期 = subscription_id
  attempt_no INT NOT NULL          -- 首次 DISPATCH=1
  run_kind TEXT NOT NULL           -- DISPATCH | RETRY | REPLAY
  subscription_revision INT NOT NULL
  task_id / run_id TEXT
  status TEXT NOT NULL             -- 派发/执行尝试状态；结果待核实另记
  error_code TEXT
  created_at / updated_at
  ```
- `RETRY`/`REPLAY` **同 `dispatch_key`**、`attempt_no+1`、新增 `market_dispatch_attempt` 行 + 新 TaskRun；**不新增 dispatch 行**。
- 复用现有 outbox 与调度器；不新建 outbox/第二套调度器；不改表名；不调用执行池写操作。

**TTL**

- 以 `market_trigger_dispatch.created_at` 为起点、按 `queueTtlMs` 计算；`PAUSED` 冻结期间不计入（`ttl_paused_at` / `paused_total_ms`，见 §3 规则 7）。
- TTL 到期 → `REJECTED(EVT_QUEUE_TTL_EXCEEDED)`，保留 payload 引用与审计；**不得静默丢弃，也不得改成 `CANCELLED`**。
- `CAND_*`（候选原因）与 `EVT_POOL_*`（池状态拒绝）分开。

**工具执行状态（来自 FLT 工具事件，TC-FLT-01）**

- `NOT_INVOKED`：无 STARTED；可安全重试。
- `INVOKED_RESULT_UNKNOWN`：有 STARTED、无 FINISHED 或结果未知；**结果待核实，永不重试/重放**。
- `INVOKED`：有 FINISHED（成功或失败）；**不自动重试**。

**重试分类**

| 分类 | 条件 | 自动重试 | 人工重试 | 处置 |
|---|---|---|---|---|
| 派发/执行前失败 | `tool_state=NOT_INVOKED` 且 `error_code ∈ {EVT_DISPATCH_FAILED, EVT_NODE_LOST, EVT_DISPATCH_LEASE_EXPIRED, EVT_CANDIDATE_RACE}` | ✓（上限内） | ✓（上限内） | 同 dispatchKey + attemptNo+1 + 新 attempt(RETRY) + 新 TaskRun；重新候选（`CAND_*`） |
| 池状态拒绝 | `EVT_POOL_DRAINING/CLOSED/PAUSED_TIMEOUT` | ✗ | ✗ | 终态 REJECTED；DRAINING payload 保留 30 天，待池恢复后重新触发/重放 |
| TTL/配额/输入/订阅非 ACTIVE | `EVT_QUEUE_TTL_EXCEEDED` / `SUB_QUOTA_EXCEEDED` / `EVT_INPUT_MISSING` / `SUB_NOT_ACTIVE` | ✗ | ✗ | 终态；需重新触发或去 MKT 修复 |
| 工具已执行但失败 | `tool_state=INVOKED`（有 FINISHED） | ✗ | ✗ | 进死信/补偿；不自动重试 |
| **结果待核实** | `tool_state=INVOKED_RESULT_UNKNOWN` | ✗ | ✗ | 进死信，**永不重试/重放**；人工核实/补偿 |
| 复核/终止类 | `EVT_REVIEW_*` / `TERMINATED_*` / `EVT_TERMINATED_*` | ✗ | ✗ | 按复核/终止链处理，不重试 |

- **自动重试上限：最多 3 次（不含首次派发；`attempt_no ≤ 4`）**；每次重试新建 attempt + 新 TaskRun；超限转死信。
- 重试一律使用订阅**当前 ACTIVE revision**（P2 §3.4），并重新做候选判定与资源门禁，不复用上次 `dispatchDecision`。
- **死信归 AUTO**：超限/不可重试转死信；死信不可关闭、不自动重放；人工重放保留原 `dispatch_key`/`eventId`，`attempt_no+1`，当前 ACTIVE revision。

## 4. 候选集与评分

### 4.1 候选过滤（硬条件，任一不满足即排除并记录原因）

```text
C1 资源 REGISTERED + attestation 有效
C2 tenant 匹配（池 tenantScope / 订阅 tenant）
C3 runtime 版本/能力满足 subscription.poolSelector.required*
D4 Assignment.state=ready 且 accept_new_tasks=true 且 observed_accept_new_tasks=true（ADR-0005）
C5 资源未 drift / lastSeen 未超时
C6 资源当前并发 < maxConcurrentRuns（含 Session 预留）
C7 资源具备订阅所需 tool namespace / skill digest（Manifest 解析结果）
C8 数据范围/合规：资源允许该 dataScope（若资源有地域/数据分级限制）
C9 风险：高风险任务只允许在受管/专用资源执行（配置）
```

### 4.2 评分（`LOAD_AWARE` 建议公式）

```text
score = w1 * (1 - utilization)                 // 负载：越空闲越高
      + w2 * (1 - queueDepth / maxQueueDepth)  // 队列
      + w3 * affinity                         // 亲和：同池/最近成功/同租户
      + w4 * aging                            // 老化：等待久的订阅加权（防饥饿）
      - w5 * recentFailurePenalty              // 近期失败/超时惩罚
utilization = activeRuns / maxConcurrentRuns
权重建议：w1=0.4, w2=0.2, w3=0.2, w4=0.15, w5=0.05（建议值，待压测后调整）
```

- 并列时按 `(priority, fire_at, dispatch_key)` 稳定排序，保证可复现。
- `ROUND_ROBIN`/`STICKY_SESSION` 作为可选策略（Session 线优先本地空闲资源；Event 线默认 LOAD_AWARE）。
- **不跨池借调**：池是容量/合规边界；跨池需显式 poolSelector 包含多个池（一期不做，避免越权）。

### 4.3 dispatchDecision（证据）

```json
{
  "schemaVersion": "eaagp.dispatch-decision/v1",
  "dispatchKey": "...",
  "subscriptionId": "sub.001",
  "considered": [
    { "resourceId": "dshres...01", "eligible": false, "reason": "CAPACITY_FULL", "score": null },
    { "resourceId": "dshres...02", "eligible": true, "score": 0.82, "utilization": 0.25, "queueDepth": 0 }
  ],
  "selected": "dshres...02",
  "pool": "pool.quality-desk",
  "capacitySnapshot": { "maxConcurrentRuns": 32, "activeRuns": 12, "queueDepth": 3 },
  "policy": "LOAD_AWARE@1",
  "decidedAt": "2026-11-11T08:00:01Z"
}
```

- 记录候选、过滤原因、评分与容量快照；供 P18 运行监控与 QA 复核；保留期与审计一致。

## 5. 容量模型

### 5.1 容量口径

| 口径 | 定义 | 用途 |
|---|---|---|
| 资源槽位 | 每资源 `maxConcurrentRuns`（由 runtimeConfig/节点能力决定） | 单资源并发上限 |
| 池容量 | Σ 池成员资源槽位 × (1 - headroomRatio) | 池级并发上限 |
| Session 预留 | `capacity.reservedForSession` | 防止 Event 挤占交互会话（建议 ≥25%） |
| 训练/维护预留 | 资源维护窗口扣减 | 避免调度到维护中资源 |
| 配额 | 订阅 `quotas.maxConcurrent/maxRuns/period` | 业务上限 |
| 实际可用 | `min(池容量-运行中, 资源槽位-运行中, 配额剩余)` | 调度判定 |

- 中心侧维护 `activeRuns` 计数（由 TaskRun 状态驱动，不信任节点自报的单一数值）；节点上报用于交叉校验，不一致 → 以中心为准 + 告警。
- 抢占：**不抢占运行中任务**；P0 可在队列中插队；运行中超时/撤销按终止处理（见 termination）。

### 5.2 建议目标（非实测，标注为建议）

| 指标 | 建议目标 | 测量条件 |
|---|---|---|
| 调度延迟（触发到 TaskRun DISPATCHING）p95 | ≤ 2s | 池 ≤64 资源、队列 ≤200、单调度器 |
| 队列等待（有容量时）p95 | ≤ 5s | 同上 |
| 调度器吞吐 | ≥ 50 触发/s（单实例） | 简单评分；不含 DB 瓶颈 |
| 容量利用率告警阈值 | >80% 持续 5min | 池级 |
| 队列深度告警阈值 | >0.8×maxQueueDepth | 池级 |
| 无容量拒绝率告警 | >5% 持续 10min | 订阅级 |
| 复发决策可解释率 | 100%（有 dispatchDecision） | 审计抽查 |

> 上述为**设计建议目标**，须在实现后以压测与生产监控验证；本文件不宣称已达标。

### 5.3 扩容/缩容（一期建议）

- 扩容：运维在池中增加资源/标签（或新池），无需改订阅；调度器自动纳入候选。
- 缩容：先把池置 `DRAINING`（拒绝新任务、等待运行中完成），再移除资源；避免中断。
- 自动扩缩容（基于队列深度/利用率）**不在本期**；如需，另立 ADR（涉及资源编排与成本）。

## 6. 并发与一致性

1. **调度器单写**：每池同一时间只允许一个调度循环（DB advisory lock 或 `SKIP LOCKED` 队列领取），避免重复派发。
2. **条件更新**：`UPDATE market_trigger_dispatch SET status='DISPATCHING' WHERE dispatch_key=$1 AND status='QUEUED'`；影响行数=0 → 已被其他调度器处理。
3. **配额扣减**：先 `UPDATE quotas SET used=used+1 WHERE used<limit` 再建 Task；失败回滚/回补。计数缓存在进程内，但**最终以 DB 条件更新为准**。
4. **建 Task 幂等**：`market_task_binding` 以 `dispatch_key` 唯一；重复建 Task 由 RUN 域 `Idempotency-Key` 兜底。
5. **崩溃恢复**：`DISPATCHING` 超过 `dispatchLeaseMs` 未推进 → 重置为 `QUEUED`（attempts+1，幂等）；已建 Task 的记录通过 `task_id` 判定，不重复建。
6. **Outbox**：订阅/触发/Task 绑定事件与业务写入同事务（复用 `outbox_events`），Relay 发布 NATS；消费者幂等。

## 7. 失败与告警

| 场景 | 行为 | 告警 | 审计 |
|---|---|---|---|
| 候选为空（池空/不兼容） | 保持队列，TTL 内重试 | `EVT_NO_CANDIDATE` | dispatchDecision |
| 容量不足（槽位满） | 排队 | `EVT_CAPACITY_SATURATED` | 容量快照 |
| 配额超限 | 拒绝 | `EVT_QUOTA_EXCEEDED` | 是 |
| 队列 TTL 到期 | 拒绝 | `EVT_QUEUE_TTL_EXCEEDED` | 是 |
| 调度器不可用 | 队列积压 | `SCHEDULER_DOWN` | 心跳 |
| 节点领取后失败 | 仅工具未执行时按 §3.8 重试（≤3 次）/换资源；已执行/结果待核实转死信 | `EVT_RUN_FAILED` / FLT 工具事件 | 证据 |
| 重复触发 | DUPLICATE | 可选 | 是 |
| 触发输入缺失 | SKIPPED | `EVT_INPUT_MISSING` | 是 |
| 订阅停止/撤销 | CANCELLED（排队）/ 终止（运行中） | `EVT_SUBSCRIPTION_STOPPED` | 是 |
| 池 `PAUSED` | 排队项冻结（暂停 TTL 计时）；超 `maxPauseHoldMs` → REJECTED | `POOL_STATE_BLOCKING_BACKLOG` / `EVT_POOL_PAUSED_TIMEOUT` | 是 |
| 池 `DRAINING` | 排队项 `REJECTED(EVT_POOL_DRAINING)`；运行中继续 | `EVT_POOL_DRAINING` | 是 |
| 池 `CLOSED` | 排队项 `REJECTED(EVT_POOL_CLOSED)`；运行中继续（不自动终止） | `EVT_POOL_CLOSED`（P1） | 是 |
| 池不存在/租户不匹配 | `REJECTED(EVT_POOL_NOT_FOUND)` | `EVT_POOL_NOT_FOUND` | 是 |

## 8. API（调度面，建议）

| # | 方法/路径 | 用途 | Action（提案） |
|---|---|---|---|
| S-01 | `GET /api/v1/market/automation-runs` | 运行列表（状态/调度决策/复核） | `mkt.automation.read` |
| S-02 | `GET /api/v1/market/automation-runs/{taskId}` | 运行详情（dispatchDecision、容量、复核） | `mkt.automation.read` |
| S-03 | `POST /api/v1/market/automation-runs/{taskId}/terminate` | 人工终止 | `mkt.automation.terminate` |
| S-04 | `GET /api/v1/market/pools/{poolId}/capacity` | 池容量/负载/队列 | `mkt.pool.read` |
| S-05 | `GET /api/v1/market/review-tasks` | 复核队列 | `mkt.automation.review` |
| S-06 | `POST /api/v1/market/review-tasks/{id}/decide` | 复核决策 | `mkt.automation.review` |

## 9. 开放决策

| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| OQ-34 | 无容量策略（排队/拒绝/扩容/降级） | 排队 + 告警 + TTL 拒绝；一期不自动扩缩容；P0 插队 | Human + Architect |
| OQ-32 | 触发类型一期范围 | SCHEDULE + API 先行 | Human + Architect |
| OQ-33 | 复核对调度的影响 | 复核通过前不占执行槽位（仅排队/待复核状态），避免占用资源 | Human + SEC |
| OQ-37 | 高风险专用资源池 | 独立 pool tag（如 `secure-worker`），高风险任务只匹配该池 | Human + SEC |
| OQ-FLT-03 | 池状态对排队项语义（PAUSED/DRAINING/CLOSED） | **已按 N9 定稿**（P11 §3）；FLT 定义、AUTO 执行；DRAINING 下运行中继续、不接新任务、可恢复 | FLT + Architect（Manager 记录关闭） |

## 10. 追溯

| 决策/需求 | 落点 |
|---|---|
| M-04 按负载动态分配 | §4 |
| PR-29 无容量排队不静默丢弃 | §3、§7 |
| DD-24 固定版本 | §2 冻结 |
| M-07 停用立即终止 | §5.1、termination |
| REQ-MKT-008/009 | 部署分离、权限分离 |

## 11. NOT RUN / 待验证

- `NOT RUN`：未实现调度器/队列/容量 API；未压测；未验证 NATS 触发链路。
- 待验证：现有 `task_run` 状态机缺 `AWAITING_REVIEW`/`TERMINATION_*`；节点轮询协议是否能在不改节点的情况下支持"复核通过后转 RUNNING"；`runtime_assignments` 的 `accept_new_tasks` 与池容量的协同。
