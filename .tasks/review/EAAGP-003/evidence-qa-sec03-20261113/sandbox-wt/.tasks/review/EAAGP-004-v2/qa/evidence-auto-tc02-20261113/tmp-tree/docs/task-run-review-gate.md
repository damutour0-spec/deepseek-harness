# 结果投递闸门与 ReviewHold（TC-RUN-03 实现说明）

- 日期：2026-11-13
- 负责：RUN（Full-stack Developer Agent）
- 依据：H-13 / C2 / C3 / D3 / H-1=A；Task Order [`.tasks/review/EAAGP-004-v2/T4-RUN-03-task-order.md`](../.tasks/review/EAAGP-004-v2/T4-RUN-03-task-order.md)
- 范围：**一期只做结果投递闸门**；工具调用前闸门不做（H-13 → 二期独立立项）。
- 状态：已实现并通过自动化测试（证据见 `.tasks/review/EAAGP-004-v2/T4-RUN-03-completion-report.md`）。

## 1. 语义

```text
TaskRun RUNNING（执行已完成，结果尚未投递）
  → POST /api/v1/task-runs/{id}/result（节点提交结果）
  → PDP 判定（结果投递风险）
      ├─ ALLOW  → 幂等投递台账写入 → TaskRun COMPLETED（output_status=DELIVERED）
      └─ REVIEW → 建 ReviewGate + ReviewTask + ReviewHold
                  释放执行槽位与该运行的 Lease（REVOKED，不 bump revocationEpoch）
                  TaskRun → AWAITING_REVIEW（output_status=GATED）
                  ★ 复核前不发生任何结果投递
                  ├─ APPROVE → 校验 payloadHash → AWAITING_REVIEW → RUNNING → 按 payloadHash 投递 → COMPLETED
                  ├─ REJECT  → AWAITING_REVIEW → TERMINATED（reason=REVIEW_REJECTED，不投递）
                  ├─ 到期    → ReviewGate/ReviewTask=EXPIRED → TERMINATED（REVIEW_EXPIRED_NOT_EFFECTIVE）
                  └─ 外部停止 → AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED
                                （reason=SUBSCRIPTION_STOPPED/GRANT_REVOKED/…；ReviewTask=CANCELLED，不记复核人驳回）
```

边界（与 H-13 一致）：一期复核发生在**执行完成之后**，只决定"是否投递"；执行阶段已发生的副作用不追溯。工具调用前阻断属于二期。

## 2. PDP 判定（补齐 SEC 缺口）

依赖核对结论：

- `governance/src/sec-resource-revocation.ts` 只实现**资源吊销**双人复核（REQUESTED/APPROVED/REJECTED/break-glass/post-review），**没有**结果投递 PDP 判定。
- 仓库中也没有服务端 `reviewHint` / `riskClass` 判定实现（仅 `asset-production.ts` 把 ToolRegistry 声明的 `riskClass` 透传到 Release 证据）。

因此本次补齐 `governance/src/result-delivery-pdp.ts`（纯函数、可整体替换）：

| 规则 | 结果 |
|---|---|
| `outputTarget.type ∈ {WEBHOOK, KB_WRITE, EXTERNAL_DELIVERY, BULK_NOTIFY, CREDENTIAL, DEVICE}` | `REVIEW` / `PDP_HIGH_RISK` |
| `reviewPolicy.mode=ALWAYS` | `REVIEW` / `POLICY_ALWAYS` |
| `outputTarget.requireReviewed=true` | `REVIEW` / `OUTPUT_TARGET_REVIEW_REQUIRED` |
| 未知 `outputTarget.type` | `REVIEW` / `OUTPUT_TARGET_UNKNOWN`（fail-safe，不静默放行） |
| `riskProfile.riskClass` ≥ 阈值（默认 `HIGH`，`RESULT_REVIEW_RISK_THRESHOLD` 可配） | `REVIEW` / `PDP_HIGH_RISK` |
| 其余（INTERNAL / SESSION_ARTIFACT / REVIEW_QUEUE / SPACE_NOTE） | `ALLOW` |

`payloadHash = sha256(canonical{tenantId, taskRunId, outputTarget, riskClass, payload})`，即审批绑定载荷；复核通过后按它幂等投递。SEC 给出权威 PDP 后只需替换该函数实现，闸门/状态机/终止链不变。

## 3. 数据模型（`governance/db/migration-v31-review-hold.sql`）

| 对象 | 用途 |
|---|---|
| `task_run.output_target / payload_hash / review_state / review_task_id / review_hold_id / output_status / termination` | 复核与投递投影；`output_target` 在派发时冻结 |
| `policy_lease.task_run_id` | 把租约绑定到运行，复核挂起时精确释放 |
| `review_gate` | 一次投递闸门（一期 `gate_point=OUTPUT_DELIVERY`），状态 `AWAITING_DECISION/RESUMED/DENIED/VOID/EXPIRED` |
| `review_task` | 复核待办与结论（`PENDING/APPROVED/REJECTED/EXPIRED/CANCELLED`），同一运行最多一个 `PENDING` |
| `review_hold` | 复核期间"不占槽位/不占 Lease"的计数与证据（`released_slot/released_lease/released_lease_ids/workload_snapshot`） |
| `task_run_output_delivery` | 投递幂等台账；`effect_key = payloadHash` 唯一，`(task_run_id, output_type, attempt)` 唯一 |

## 4. 状态机（`governance/src/task-run-state.ts`）

C3 8 态接入：`RUNNING / AWAITING_REVIEW / TERMINATION_REQUESTED / TERMINATING / TERMINATED / TERMINATED_UNCERTAIN / COMPLETED / FAILED`（历史 `PENDING/DISPATCHING/RESUMING/CANCEL_*` 保留兼容）。

- `AWAITING_REVIEW → TERMINATED` 直达边**只**用于复核结论（`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE` / `OUTPUT_DELIVERY_DENIED`）。
- 一切外部终止必须 `AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED*`（C-1 / D3），`termination.chain` 记录实际链路。
- 无 `TERMINATED_PARTIAL`（partial 是 `termination.partial` 标记）；无 TaskRun `EXPIRED`。
- 槽位口径：`AWAITING_REVIEW` 不占执行槽位；`PENDING`（已建未派发）也不占，容量在派发入口判定。

## 5. API

| 方法/路径 | 身份 | 说明 |
|---|---|---|
| `POST /api/v1/task-runs/{id}/result` | 节点证书 | 提交结果并触发 PDP；`ALLOW`→200 `COMPLETED`，`REVIEW`→202 `AWAITING_REVIEW` |
| `GET /api/v1/task-runs/{id}/review` | 节点/用户 | 状态 + 闸门 + 复核任务 + ReviewHold + 投递台账 |
| `GET /api/v1/review-tasks?status=PENDING` | 用户（租户内） | 复核队列 + `pendingCount` |
| `GET /api/v1/review-tasks/{id}` | 用户（租户内） | 复核详情 |
| `POST /api/v1/review-tasks/{id}/decide` | 复核角色（`admin`/`automation-reviewer`/`reviewer`/`sec-approver`） | `{decision: APPROVE|REJECT, expectedPayloadHash?, reason?}`；`payloadHash` 不符 409，重复决策 409，超期 410 |
| `GET /api/v1/review-holds?status=HELD` | 用户（租户内） | ReviewHold 列表/待复核积压 |
| `POST /api/v1/task-runs/{id}/terminate` | 用户（租户内） | 人工终止；原因只允许 `MANUAL`/`SAFETY_POLICY`，其它 400 |
| `POST /api/v1/task-runs/{id}/termination-request` | `admin`/`automation-operator`/`system` | 系统终止事件入口（订阅停止/撤权/资源安全失败 → D3 终止链） |

防绕道：带 `outputTarget` 的运行调用 `POST /api/v1/task-runs/{id}/complete` 返回 409 `RESULT_DELIVERY_REQUIRED`，结果必须经投递闸门。

### 审计事件（Outbox，与业务写入同事务）

| 事件 | 触发 |
|---|---|
| `taskrun.<tenant>.REVIEW_GATE_OPENED` | 进入 `AWAITING_REVIEW`（含 `effectKey`、`riskClass`、`releasedLeaseIds`、槽位前后计数） |
| `taskrun.<tenant>.REVIEW_APPROVED` / `REVIEW_REJECTED` | 复核结论 |
| `taskrun.<tenant>.REVIEW_GATE_EXPIRED` | 超 `reviewMaxHold` 未决 |
| `taskrun.<tenant>.REVIEW_GATE_VOIDED` / `TERMINATED` | 外部终止事件（D3 终止链） |
| `taskrun.<tenant>.OUTPUT_DELIVERED` | 幂等投递台账落库（ALLOW 或 APPROVE 后） |


## 6. 配置

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `REVIEW_MAX_HOLD_MS` | `86400000`（24h） | 挂起保留期限；到期结果不生效、不自动通过 |
| `REVIEW_SLA_MINUTES` | `120` | 复核 SLA（待办倒计时） |
| `REVIEW_MAX_PENDING` | `100` | 租户待复核上限；超限新提交 503 `REVIEW_BACKLOG_FULL` |
| `RESULT_REVIEW_RISK_THRESHOLD` | `HIGH` | PDP 复核阈值 |
| `RESULT_REVIEW_POLICY_VERSION` | `pol.result-delivery.v1` | 判定策略版本（写入闸门证据） |
| `TASK_RUN_MAX_CONCURRENT_PER_INSTANCE` | `0`（不限） | 每实例执行槽位上限；复核挂起后槽位可被其它运行重新占用 |

## 7. 未覆盖（NOT RUN）

- 真实外部投递适配器（webhook / KB 写入 / 连接器）未接入：本期只写**受治理的幂等投递台账**（`adapter=journal`），由后续投递层消费；未对任何外部系统发起请求。
- ReviewGate 的超时自动巡检（后台任务）未实现：到期在复核决策入口判定；未接入定时器。
- `AWAITING_REVIEW` 的跨资源恢复（`portable` 判定）、SLA 升级（ESCALATE）未实现（一期按"过期不生效"）。
- RUNNING 状态的系统终止仍由节点 SP 安全点链（TC-RUN-09）负责；本模块对 RUNNING 终止返回 409，不伪造 `TERMINATED`。
- 工具调用前闸门（H-13 二期）、ACP 改动、MKT 订阅对象与审批前端均未涉及。
