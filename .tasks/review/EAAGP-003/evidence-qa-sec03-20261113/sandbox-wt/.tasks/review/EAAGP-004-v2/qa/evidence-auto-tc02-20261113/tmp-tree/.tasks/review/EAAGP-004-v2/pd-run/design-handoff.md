# RUN 模块 Design Handoff — 页面 · 数据 · API 映射（T4-RUN，2026-11-12 返工版）

- 文档状态：`DRAFT`（PD 交付；未冻结，不构成实施授权）
- 返工依据：`decisions/adopted-decisions.md`（A6/C3/D2，四方调和 + Human 采纳）、`design-review-decision-table.md`；修复 F-B1～F-B6、F-I2
- 上游：[IA](./information-architecture.md)、[Interaction Spec](./interaction-spec.md)、[UI State Matrix](./ui-state-matrix.md)、[High-fidelity UI](./high-fidelity-ui.md)
- 技术依据：[immediate-termination.md](../architect/immediate-termination.md)、[run 板块影响方案](../architect/module-impact-plans/run.md)、[scheduling-and-capacity.md](../architect/scheduling-and-capacity.md)、[详细方案设计 v3.2](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md)
- 重要声明：
  - API 路径、字段、Action 为**产品侧建议契约**，不是已批准接口；阶段三 Architect 定稿、阶段四联合校验后冻结。
  - 复用接口以当前代码为准（`governance/src/fleet-v1.ts`、`lease-v1.ts`、`node-agent/node-agent.mjs`），缺少的标注 `NEW` / `EXTEND`；不得据此修改生产代码。
  - `run.*` Action 仅为提案，保持 `PROPOSED_NOT_REGISTERED`；命名空间统一待 Architect+SEC（评审 §4「可直接处理」）。

## 1. 页面 → 读模型 → API 总表

| 页面 | 主要读模型 | API（建议） | 复用/新增 | 权限 Action | 刷新/异步 |
|---|---|---|---|---|---|
| RUN-01 运行监控 | `RunRowPage` + `RunStats` + `DispatchQueueProjection` | `GET /api/v1/task-runs?mode&sourceType&sourceId&poolId&instanceId&risk&status&outputState&cursor` + `GET /api/v1/task-runs/stats` + `GET /api/v1/dispatch-queue?poolId&status&cursor`（AUTO 投影） | **EXTEND** task-runs；**NEW** dispatch projection | `run.run.read` | 列表 30s、运行中 10s |
| RUN-02 TaskRun 详情 | `RunDetail` + `DispatchDecision` + `OutputDelivery` + `RunEvidenceRow[]` + `LeaseSummary` + `ReviewSummary` | `GET /api/v1/task-runs/{runId}` + `GET /api/v1/task-runs/{runId}/evidence` | **EXTEND**（字段/状态扩展） | `run.run.read` / `run.evidence.read` | 10s；终止中 3s |
| 终止确认弹窗 | `TerminationPreview` | `GET /api/v1/task-runs/{runId}/termination-preview`（只读预检）+ `POST /api/v1/task-runs/{runId}/terminate` | **NEW**；terminate 呼应 T-02（Event）/T-01（Session） | `mkt.session.terminate / mkt.automation.terminate` | 单飞 + CAS |
| RUN-03 复核队列 | `ReviewTaskPage` | `GET /api/v1/reviews?status&escalationState&risk&source&slaState&cursor` | **NEW** | `mkt.automation.review` | 30s |
| RUN-04 复核详情 | `ReviewTaskDetail` + `ReviewEvidence` | `GET /api/v1/reviews/{reviewId}` + `POST /api/v1/reviews/{reviewId}/decide` | **NEW** | `mkt.automation.review` / `mkt.automation.review` | 决策 nonce |
| RUN-05 终止与补偿 | `TerminationPage` + `CompensationRow[]` | `GET /api/v1/terminations?status&isPartial&cursor` + `GET /api/v1/compensations?status` | **NEW**（对应 T-05） | `run.termination.read` / `run.compensation.read + sec.compensation.approve` | 30s |
| RUN-06 终止证据 | `TerminationDetail` | `GET /api/v1/terminations/{terminationId}` | **NEW** | `run.evidence.read` | 手动 |
| RUN-07/08 Lease | — | **SUPERSEDED**：页面/数据/API 权威归 DELIV DLV-C04；RUN 只在 RUN-02 展示只读摘要 | 删除（P4/A5） | — | — |
| 派发队列（AUTO 投影） | `DispatchQueueRow` | `GET /api/v1/dispatch-queue`（AUTO 权威，RUN 只读） | **NEW**（AUTO 主责） | `run.run.read`（只读投影） | 15s |
| Session TaskRun 绑定 | `TaskBindRequest` | `POST /internal/run/tasks:bind`（E-01 创建 Task；Ready 且 Lease ACTIVE 后由 RUN 创建/绑定 TaskRun） | **NEW**（P8） | 系统/服务间 | 幂等键 = E-01 Idempotency-Key |
| 重试 / 死信重放 / 取消排队 | `DispatchAction` | **AUTO 负责**；RUN 只深链 | 不在 RUN | AUTO 权限 | — |
| 全局 404/403 | `CapabilityProjection` | `GET /api/v1/me/capabilities?workspace=runtime` | **EXTEND** | 身份自检 | 登录/切换 |

> 所有列表返回 `{items, nextCursor}`；错误 `{error:{code,message,requestId}}`。

## 2. 读模型字段（页面渲染所需）

### 2.1 RunRow（TaskRun；不含排队项）

| 字段 | 类型 | 说明/来源 |
|---|---|---|
| `runId` / `taskId` / `title` | string | TaskRun/Task 权威 |
| `mode` | `SESSION`/`EVENT` | Task 模式 |
| `sourceType` / `sourceId` / `sourceLabel` | enum/string | **Event → SUBSCRIPTION**；**Session → GRANT**（+ `orgPositionId`） |
| `status` | enum | **P3 8 态**（见 §4）；`DISPATCHING`/`ARCHIVED`/`REJECTED`/`QUEUED` 不是 TaskRun 状态 |
| `riskLevel` | `LOW/MEDIUM/HIGH` | 发布/任务/Policy |
| `poolId` / `instanceId` | string | 调度池/实例 |
| `progress` / `totalSteps` / `currentStep` | int/string | 当前步骤 |
| `retryCount` / `maxRetry` / `lastErrorCode` | int/string | 失败只读；重试由 AUTO |
| `deadLetterId` / `deadLetterSource` | string/enum | `RUN` / `OUTPUT` / `COMPENSATION`；只读 |
| `leaseId` / `leaseStatus` | string/enum | **仅 Session**；Event 为 null（P4） |
| `reviewTaskId` / `reviewSlaRemainingMs` / `escalationState` | string/int/enum | 复核与超时升级 |
| `terminationId` | string/null | 关联终止记录 |
| `sourceRevision` | string | Event: subscriptionRevision；Session: grant + 组织岗位 |
| `outputState` / `deliveryReceipt` | enum/string | 输出投递状态（列表可筛） |
| `traceId` / `startedAt` / `updatedAt` | string | 证据串链 |

### 2.2 RunDetail（追加）

| 字段 | 类型 | 说明 |
|---|---|---|
| `fixedFacts` | `{releaseId,releaseDigest,artifactId,artifactDigest,rolePackage,contextSnapshotId,runtime,assignmentId,dataScope[],sourceRevision}` | 创建时冻结；**重试不得换版本（无 PIN）** |
| `executionState` / `lastKnownStatus` / `lastHeartbeatAt` | enum | UNKNOWN 时显示"不要当作成功或失败" |
| `dispatchDecision` | object（见 2.8） | 来自 AUTO，只读 |
| `outputDelivery` | object（见 2.9） | 输出/投递状态 |
| `tools[]` / `evidence[]` / `lease` / `review` | 见 2.4～2.7 | — |
| `termination` / `partial` | 见 2.3 | — |

### 2.3 TerminationRecord（RUN-05/06、弹窗）

| 字段 | 类型 | 说明 |
|---|---|---|
| `terminationId` / `runId` | string | 幂等 |
| `status` | `REQUESTED/TERMINATING/TERMINATED/TERMINATED_UNCERTAIN` | `TERMINATED_UNCERTAIN` = grace/证据截止/资源吊销等未达安全点（自动 SP3）；**无 PARTIAL 状态** |
| `partial` | `{isPartial,completedSteps,totalSteps,outputRef,outputHash,pendingSteps[]}` | **标记，不是状态**；可在 TERMINATED 上为 true |
| `trigger` | string | `system:grant-revoke`（Session）/`system:subscription-stopped`（Event）/`system:resource-revoked`/`system:lease-expired`/`system:timeout`/`manual:{user}` |
| `reason` / `reasonRef` | enum/string | **人工只允许 `MANUAL`/`SAFETY_POLICY`**；系统原因只读展示 |
| `safePoint` | enum | **实际值** = max(SP1, 工具声明)；人工不可选 |
| `autoEscalated` | bool | grace 超时自动 SP3 → true |
| `requestedAt` / `requestedBy` / `deadlineAt`(grace) / `evidenceDeadline` / `safePointReachedAt` / `terminatedAt` | ISO | 时间链 |
| `revocationEpoch` | int | 撤销代次 |
| `sideEffects[]` | `{toolId,mode,argsHash,resultHash,occurred,unknown,compensation,compensationStatus}` | 补偿 |
| `evidenceDigest` / `signature` | string/object | 终止证据（purpose 待 OQ-42 扩展） |
| `preview`（仅预检） | `{platformFloor,toolDeclaredSafePoint,actualSafePoint,inFlightTool,effects[],outputContract,partialProgress,leaseImpact[]}` | 弹窗只读来源 |

### 2.4 ToolInvocationRow

| 字段 | 说明 |
|---|---|
| `toolId` / `runtimeToolName` / `executionMode` | GATEWAY / LOCAL / CONNECTOR |
| `riskLevel` / `terminationPolicy` | 风险与声明安全点；用于计算实际安全点 |
| `status` | `OK/FAILED/IN_FLIGHT/BLOCKED_BY_REVIEW/UNKNOWN` |
| `sideEffectOccurred` / `sideEffectUnknown` | **BLOCKED_BY_REVIEW 必为 false/false** |
| `compensationMode` / `compensationStatus` | BLOCKED 时为 `—` |
| `argsHash` / `resultHash` / `evidenceRef` | 摘要，原文需授权 |

### 2.5 EvidenceRow

| 字段 | 说明 |
|---|---|
| `evidenceType` | `DISPATCH_DECISION/TOOL_EXECUTION/OUTPUT_DELIVERY/READY/TERMINATION/REVIEW_DECISION/LEASE/COMPENSATION_*` |
| `ref` / `digest` / `signature{keyId,purpose,signedAt}` / `occurredAt` / `note` | 摘要 + 签名 |

### 2.6 LeaseView（Session；页面权威 A5 归 DELIV）

| 字段 | 说明 |
|---|---|
| `leaseId` / `runId` / `sessionId` | 仅 Session |
| `resourceId` / `grantId` | 资源与 Grant |
| `status` | `ISSUED/ACTIVE/EXPIRING（UI 派生）/OFFLINE_HALTED/REVOKED/EXPIRED` |
| `expiresAt` / `remainingMs` / `sequence` / `revocationEpoch` | TTL/序号/epoch |
| `lastRenewAt` / `renewalFailures[]` | 续租事实 |
| `offlinePolicy` / `evidenceOutboxCount` / `terminationId` | 离线策略与关联终止 |
| Event Lease | **P4 已定无 SessionLease，不返回/不展示** |

### 2.7 ReviewTask

| 字段 | 说明 |
|---|---|
| `reviewTaskId` / `runId` / `sourceId` | 关联 |
| `status` | `PENDING/APPROVED/REJECTED/EXPIRED/CANCELLED` | `TO_SESSION` 是**决策结果**（decision），不是状态；订阅停用 → CANCELLED（D3） |
| `escalationState` / `escalatedTo` / `slaState` | `REVIEW_SLA_EXCEEDED → ESCALATE`；结果不生效 |
| `riskLevel` / `riskReasons[]` / `pdpRuleHits[]` | 风险依据 |
| `readSteps[]` | 已完成只读步骤 |
| `pendingDeliveries[]`（原 `blockedCalls`） | 待投递输出（未投递）：`{target,mode,risk,effect:'未投递',outputHash,payloadHash}`；一期复核为结果投递闸门 |
| `output` / `resultState` | 拟执行输出；`NOT_EFFECTIVE` 直到决策 |
| `reviewerRole` / `assignedReviewer` / `submittedBy` / `dutiesCheck` | 资格与职责分离 |
| `decision` / `decidedBy` / `decidedAt` / `reasonCode` / `decisionNonce` | 决策 |

### 2.8 DispatchDecision（AUTO 提供）

| 字段 | 说明 |
|---|---|
| `dispatchKey` / `subscriptionId` / `poolId` | 派发主键与来源 |
| `considered[]` | `{resourceId,eligible,reason,score,utilization,queueDepth}` |
| `selected` / `policy` / `capacitySnapshot` / `decidedAt` | 选中/策略/容量快照/时间 |
| 展示约束 | RUN-02 只读；RUN 不重新调度 |

### 2.9 OutputDelivery（AUTO 提供）

| 字段 | 说明 |
|---|---|
| `state` | `PENDING/DELIVERED/FAILED/BLOCKED_BY_REVIEW/NOT_DELIVERED/UNKNOWN` |
| `target` / `receipt` / `deliveredAt` / `retryCount` / `deadLetterId` | 投递事实 |
| `requireCompleted` / `requireReviewed` | 输出契约 |
| 归属 | 投递失败重试/死信由 AUTO；partial/终止结果按契约拒绝投递 |

## 3. 动作 → API → 幂等/审计/权限（返工后）

| 动作 | API（建议） | 请求要点 | 幂等/CAS | 成功语义 | 权限 | 审计事件 |
|---|---|---|---|---|---|---|
| 终止预检 | `GET /task-runs/{id}/termination-preview` | — | 只读 | 200 preview（含 actualSafePoint） | `mkt.session.terminate / mkt.automation.terminate` | 无 |
| 终止 TaskRun | `POST /task-runs/{id}/terminate` | `reason`（仅 MANUAL/SAFETY_POLICY）、`reasonRef`、`expectedStatus`、`expectedRevocationEpoch`、`Idempotency-Key`（以 runId 活跃记录为准） | **同一 runId 只有一条活跃终止记录**；重复提交返回既有 terminationId（200） | 202 `TERMINATION_REQUESTED` + terminationId | `mkt.session.terminate / mkt.automation.terminate` | `TERMINATION_REQUESTED` / `SAFE_POINT_REACHED` / `TERMINATED*` |
| 复核决策 | `POST /reviews/{id}/decide` | `decision`（APPROVED/REJECTED/TO_SESSION）、`reasonCode`、`note`、`decisionNonce` | nonce 一次性 + 版本 CAS | 200；APPROVED/REJECTED → ReviewTask 终态；TO_SESSION → ReviewTask CANCELLED + 待办/回执；驳回 → TaskRun `TERMINATED(reviewDecision=REVIEW_REJECTED)` | `mkt.automation.review` + reviewerRole + 职责分离 | `REVIEW_APPROVED/REJECTED/TO_SESSION` |
| 复核超时升级 | 由 SLA 定时器/策略 | 不自动决策 | — | `ESCALATE`；结果不生效 | 系统 | `REVIEW_SLA_EXCEEDED` / `REVIEW_ESCALATED` |
| 补偿读取 / 处置 | `GET /compensations`（读）/ `POST /compensations/{id}/decide`（处置审批） | `decision`（APPROVE/REJECT/MANUAL）、`reason`、nonce | 状态 CAS | 200 | 读 `run.compensation.read`；处置 `sec.compensation.approve`（C-1） | `COMPENSATION_*` |
| Session TaskRun 绑定 | `POST /internal/run/tasks:bind` | `sessionId`、`taskId`、`orgPositionId`、`Idempotency-Key` | 与 E-01 同幂等键 | 201/200 TaskRun（Ready + Lease ACTIVE 后） | 服务间（E-01/DELIV） | `TASK_RUN_BOUND` |
| 重试 | **AUTO**：`POST /dispatch/...` | 使用订阅当前 ACTIVE revision；无 PIN | AUTO | 新 TaskRun | AUTO | AUTO |
| 死信重放 | **AUTO**（运行/输出）；补偿死信随 OQ-SEC-07 | — | AUTO/SEC | — | AUTO/SEC | AUTO/SEC |
| 取消排队 | **AUTO**：派发层 `CANCELLED` | — | 派发状态 CAS | 不进入终止链 | AUTO | `DISPATCH_CANCELLED` |
| 只读对账 | `GET /task-runs/{id}` | — | 只读 | 可能仍 UNKNOWN | `run.run.read` | 可选 |
| 证据下载 | `GET /evidence/{evidenceId}/download` | 二次授权原因 | 幂等 | 导出任务/签名 URL | `run.evidence.read` + 敏感查看 | `SENSITIVE_VIEW` / `EVIDENCE_EXPORTED` |
| 手动续租 | **不提供** | — | — | — | — | — |

**HTTP 状态**：400 参数；401 未认证；403 无权限/职责分离；404 不存在或无权（统一）；409 状态冲突/已被处理；422 预检失败/证据无效；202 已受理；503 依赖不可用。

**错误码映射**：`TASK_RUN_INVALID_TRANSITION`（409 状态已变）、`TERMINATION_ALREADY_REQUESTED`（幂等 200）、`TERMINATION_CONFLICT`（终态不可终止）、`TERMINATION_EVIDENCE_INVALID`（422）、`REVIEW_ALREADY_DECIDED`（409）、`REVIEW_DUTIES_SEPARATION`（403）、`REVIEW_SLA_EXCEEDED`（升级，结果不生效）、`COMPENSATION_NOT_ALLOWED`、`RUN_FORBIDDEN`、`RUN_API_UNAVAILABLE`。

## 4. 状态机与 UI 状态映射（P3 8 态 / C3 / D2）

```text
TaskRun（RUN 域，提案 RUN-EXT-01；仅 8 态）
RUNNING → AWAITING_REVIEW（PEP 在首个外部副作用调用/输出投递处阻断）
AWAITING_REVIEW → RUNNING（通过后执行被阻断调用/投递）
AWAITING_REVIEW → TERMINATED（reviewDecision=REVIEW_REJECTED，结果不生效，可转会话）
RUNNING/AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING
TERMINATING → TERMINATED（安全点）/ TERMINATED_UNCERTAIN（grace 超时/证据截止/资源吊销，自动 SP3）
RUNNING → COMPLETED / FAILED
FAILED → 新 TaskRun（AUTO 重试；不换版本）；重试耗尽/投递失败 → 独立死信对象
派发层（AUTO，不是 TaskRun）：QUEUED/DISPATCHING/DISPATCHED/REJECTED/SKIPPED/DUPLICATE/CANCELLED
管理归档（投影，不是 TaskRun 状态）：ARCHIVED
```

| UI 状态 | 映射 | 显示约束 |
|---|---|---|
| 派发队列 | dispatchKey 状态 | 只读 AUTO 投影；**不提供**终止/取消；`CANCELLED` 不进终止链 |
| 运行中 | `RUNNING` | Session Lease 只读摘要；Event 无 SessionLease（P4） |
| 待复核（一期结果投递闸门） | `AWAITING_REVIEW` | 执行已完成、结果未投递；ReviewHold 释放槽位/Lease；不做工具调用前复核 |
| 终止中 | `TERMINATION_REQUESTED`/`TERMINATING` | 已请求 ≠ 已终止；实际安全点只读 |
| 已终止 | `TERMINATED`（可 + `isPartial` / `REVIEW_REJECTED`） | 状态与标记分开显示 |
| UNCERTAIN | `TERMINATED_UNCERTAIN` | grace/证据截止/资源吊销自动 SP3；不显示成功 |
| 失败/死信 | `FAILED` + deadLetter 对象 | RUN 只读 + AUTO 深链 |
| 完成 | `COMPLETED` | 显示输出投递状态（AUTO） |
| 复核升级/取消 | PENDING + escalationState / CANCELLED | `SLA 超时 → ESCALATE → 过期不生效`；停用 → CANCELLED（不记驳回）；TO_SESSION 是 decision |

## 5. 与既有实现的衔接（已核实事实）

| 现状 | 证据 | 本设计使用 | 缺口/建议 |
|---|---|---|---|
| TaskRun 11 状态无 `AWAITING_REVIEW`/`TERMINATION_*`/`TERMINATED_UNCERTAIN` | `fleet-v1.ts` L455–466 | UI 投影新状态 | **EXTEND** 状态机 + Migration；非法流转 409 |
| 既有流转接口 `/task-runs/{id}/{dispatch\|start\|pause\|...}` | `fleet-v1.ts` L492–501 | 保留旧动作兼容 | 新增 `terminate` 独立端点；不复用 `cancel`（语义不同） |
| 列表 `GET /task-runs` 无筛选/统计 | `fleet-v1.ts` L365 | RUN-01 需要筛选/stats | **EXTEND** |
| 派发队列在 AUTO（`market_trigger_dispatch`） | `scheduling-and-capacity.md` §2/§3 | RUN 只读投影 + 深链 | **NEW** 投影 API；主键 dispatchKey；不建 TaskRun |
| 重试/死信重放归 AUTO | `scheduling-and-capacity.md` §9；G3 | RUN 只读 + 深链 | RUN 不提供动作 |
| 终止/安全点/partial 未实现 | `immediate-termination.md` §13 | 弹窗/证据按契约投影 | 待 Developer 实现；UI 不伪造回执 |
| 复核队列/决策无后端 | `scheduling-and-capacity.md` S-05/S-06 | RUN-03/04 | **NEW**；与 SEC 审批链/职责分离对齐；决策权归属待 F-I4/P5 |
| `lease-v1.ts` 仅最小 revoke | `governance/src/lease-v1.ts` | Lease 只在 RUN-02 只读摘要 | **页面/数据/API 权威归 DELIV（P4/A5）；RUN-07/08 SUPERSEDED** |
| Event TaskRun 是否有 Lease 无定义 | `resource-manifest-contract.md` §5 | 不展示 Event 租约 | **P4 已定：Event 无 SessionLease** |

## 6. 需 Architect/SEC/Manager 回填（返工后）

1. `task_run` 状态机 v2 完整合法流转表（**P3 8 态**）；`TERMINATED_UNCERTAIN` 纳入 TaskRun；`DEAD_LETTER` 是否作为 TaskRun 状态（本设计按独立死信对象处理，待确认）。
2. 派发队列投影 API 与 `dispatchKey` 权限：RUN 只读，AUTO 写；`DISPATCHING`/`ARCHIVED` 作为投影字段而非 TaskRun 状态。
3. 终止预检字段与实际安全点计算（`max(SP1, ToolRegistry terminationPolicy)`）的服务端权威。
4. 终止幂等语义：同一 runId 只有一条活跃终止记录（F-P7），以及 200/409 的最终状态码。
5. 复核决策权归属：`mkt.automation.review` + `reviewPolicy.reviewerRole` vs SEC 审批（F-I4 / P5）。
6. 复核期间是否释放槽位/Lease（H-1）；Event 无 SessionLease 已由 P4 定。
7. 复核 SLA 超时 `ESCALATE → 过期不生效` 的定时器/审计与升级对象；ReviewTask CANCELLED 的触发（订阅停用 D3）。
8. Lease 页面权威归 DELIV（P4/A5），RUN-07/08 SUPERSEDED；`baseline-summary`/Task Order 需同步。
9. 补偿死信与补偿队列归属（OQ-SEC-07）；"关闭死信"是否允许（N12）；补偿处置走 `sec.compensation.approve` 需 SEC 确认。
10. 证据下载/原文授权与审计事件名；termination-evidence purpose 扩展（OQ-42）。
11. Action 命名空间（P5 方案 A：`mkt.*` 保留 + `run.termination.read` / `run.compensation.read` / `sec.compensation.approve`）与 SEC 注册。
12. `POST /internal/run/tasks:bind` 的服务间认证、幂等键与失败码（`SES_TASK_BIND_FAILED`）。

## 7. 追溯（返工后）

| 依据 | 落点 |
|---|---|
| A6 / F-I2 P18/P19 归 RUN；AUTO 深链 | §1、IA §1.1、RUN-01/03 |
| A6 RUN 接收调度决策卡/输出投递/ESCALATE | §2.8/2.9、RUN-02 dispatch/output、RUN-03 escalation |
| A4 / G3 派发队列/重试/死信重放归 AUTO | §1、§3、RUN-01 只读投影 |
| C3 完整终止链 / partial 标记 / UNCERTAIN / 派发层 CANCELLED | §2.3、§4 |
| D2 人工不选安全点 / max(SP1, 声明) / 超 grace 自动 SP3 / 原因限定 | §3、§4、终止弹窗 |
| C2 / F-B2 副作用前复核 | AWAITING_REVIEW 映射、`BLOCKED_BY_REVIEW` 副作用未发生 |
| F-B1 队列对象 | §2.1/§4、dispatch projection |
| F-B3 安全点追溯 | §3、§4；OQ-30=A（SP1） |
| F-B4 重试不换版本 | §2.2 fixedFacts、AUTO 重试说明 |
| F-B5 partial 语义 | §2.3、§4 |
| F-B6 Event↔Subscription / Session↔Grant；人工原因限定 | §2.1、§3 |
| A5 / P4 Lease 页面归属与 Event Lease | §2.6、§6 |
| AC-1/2/3 | 全模块 |
| PR-29 / PR-33 / PR-44 | 队列告警、版本冻结、Lease fail-closed |
