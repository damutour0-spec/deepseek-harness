# `usage-grant` / `automation-subscription` 状态机（含 ACTIVATION_PENDING 与回执驱动）

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（契约返工轮）
- 主责：Architect Agent；流程负责人：Manager Agent；Grant/Subscription 状态权威 = MKT
- 返工来源：`joint-check-rework-task.md` P0-5；`joint-check-sec-flt.md` §2.6、ACT-JC-02/04、§1.5、§9.2 FIX-02/FIX-03、§11.2 第 3 条
- 上游现状：`usage-grant-contract.md` §4（`PENDING_APPROVAL → ACTIVE` 直达）、`automation-subscription-contract.md` §4（同）
- 配套：`activation-receipt-contract.md`、`sec-approval-api-contract.md`、`grant-subscription` 相关契约（G-01～G-09、A-01～A-10）
- 效力：只定义目标状态机与契约增量；本轮**不修改** `usage-grant-contract.md` / `automation-subscription-contract.md` 原文，不改生产代码/PD 文件。

---

## 0. 结论

**问题**：两份契约都把“SEC 审批通过 + payloadHash 一致”直接写成 `PENDING_APPROVAL → ACTIVE`。这等于承诺“审批通过 = 已生效”，与 PD 的 `ACTIVATION_PENDING → ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED` 直接冲突。

**修复**（沿用联合校验 §2.6“增加子状态”的口径，不新增顶层 status）：

- 业务对象 `status` 仍然是生命周期权威：`DRAFT / PENDING_APPROVAL / ACTIVE / REJECTED / REVOKED / EXPIRED / SUPERSEDED`（订阅另有 `PAUSED / STOPPED`）。
- 新增**子状态** `activation_state`（列在业务表 + 审批投影）：`N/A / ACTIVATION_PENDING / ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED`。
- 审批通过只把 `activation_state` 置 `ACTIVATION_PENDING`；**只有 MKT 回执 `RECEIVED + ACTIVE` 才能把 `status` 置 `ACTIVE`**。
- `ACTIVATION_PENDING` 期间业务 `status` 保持 `PENDING_APPROVAL`（与 PD 表“APPROVED + Grant PENDING_APPROVAL + 回执 PENDING”一致）。

---

## 1. 双层状态模型与不变量

### 1.1 两层

| 层 | 字段 | 权威 | 取值 |
|---|---|---|---|
| 生命周期 | `market_grant.status` / `market_subscription.status` | MKT | 见 §2/§3 |
| 激活子状态 | `market_grant.activation_state` / `market_subscription.activation_state` | MKT（由 SEC 回执驱动） | `N/A/ACTIVATION_PENDING/ACTIVE/ACTIVATION_FAILED/RECEIPT_LOST/PARAM_CHANGED` |
| 审批投影 | `approvals.activation_state` | SEC | 同上，与业务表同值 |

### 1.2 不变量（实现/测试必须校验）

| ID | 不变量 |
|---|---|
| GS-INV-01 | `status=ACTIVE` ⇔ `activation_state=ACTIVE` 且存在 `sec_activation_receipt(state=RECEIVED, mkt_status=ACTIVE)` |
| GS-INV-02 | **不存在** `PENDING_APPROVAL → ACTIVE` 的直接边；审批 `APPROVED` 只能到 `activation_state=ACTIVATION_PENDING` |
| GS-INV-03 | `status=PENDING_APPROVAL ∧ approval.status=APPROVED` ⇒ `activation_state ∈ {ACTIVATION_PENDING, ACTIVATION_FAILED, RECEIPT_LOST}` |
| GS-INV-04 | `activation_state=PARAM_CHANGED` ⇒ `approval.status=INVALIDATED` ∧ `status=DRAFT` |
| GS-INV-05 | `activation_state=ACTIVE` 是**历史事实**：之后 `REVOKED/EXPIRED/SUPERSEDED/STOPPED` 不清空该值（表示“曾经激活成功”） |
| GS-INV-06 | `RECEIPT_LOST`/`ACTIVATION_FAILED` 不得推导出 `ACTIVE`；只能由新的有效回执或重新审批改变 |
| GS-INV-07 | 回执的 `subjectType/subjectId/payloadHash` 必须与业务对象和审批一致；不一致拒收（`ACTIVATION_SUBJECT_MISMATCH`） |
| GS-INV-08 | 所有状态写入使用 `WHERE id=$1 AND status=$2 AND revision=$3` CAS；冲突 `409 *_CONCURRENT_STATE` |
| GS-INV-09 | 撤销优先：审批通过/激活与撤销并发时，撤销赢；不得复活 |
| GS-INV-10 | `activation_state=N/A` 表示“激活流程尚未开始”或“该 kind 无需回执”（历史 `market-install`/`TOOL_ACTION`、批量）；Grant/Subscription 在**审批通过后**必须离开 `N/A`；审批未决时保持 `N/A` |

---

## 2. UsageGrant 状态机

### 2.1 状态

| 状态 | 含义 | 终态 |
|---|---|---|
| `DRAFT` | 草稿/参数变更后 | 否 |
| `PENDING_APPROVAL` | 已提交，等待审批与激活 | 否 |
| `ACTIVE` | 已生效（回执 ACTIVE 后才可进入） | 否 |
| `REJECTED` | 审批驳回 | 是 |
| `REVOKED` | 已撤销（含岗位失效/租户停用） | 是 |
| `EXPIRED` | 到期 | 是 |
| `SUPERSEDED` | 被新 Grant 取代 | 是 |

### 2.2 状态图

```mermaid
stateDiagram-v2
  [*] --> DRAFT: 创建草稿
  DRAFT --> DRAFT: 编辑参数（未提交）
  DRAFT --> PENDING_APPROVAL: 提交审批（G-04）
  PENDING_APPROVAL --> PENDING_APPROVAL: 审批通过 → activation=PENDING
  PENDING_APPROVAL --> PENDING_APPROVAL: 回执 FAILED/LOST → activation=FAILED/LOST
  PENDING_APPROVAL --> ACTIVE: 回执 RECEIVED+ACTIVE
  PENDING_APPROVAL --> REJECTED: 审批 REJECT
  PENDING_APPROVAL --> DRAFT: 撤回/审批 EXPIRED/INVALIDATED/PARAM_CHANGED
  ACTIVE --> REVOKED: 撤销/岗位失效/租户停用
  ACTIVE --> EXPIRED: 到期
  ACTIVE --> SUPERSEDED: 新 Grant 生效
  REJECTED --> [*]
  REVOKED --> [*]
  EXPIRED --> [*]
  SUPERSEDED --> [*]
```

### 2.3 流转表

| # | From → To | 触发 | 命令/事实 | 前置校验 | 副作用 | 失败码 | 审计 |
|---|---|---|---|---|---|---|---|
| G-T1 | `[*] → DRAFT` | 创建草稿 | 命令 `G-01` | 岗位有效、能力 ⊆ revision、固定版本 | 生成 `capabilityDigest` | `GRANT_INVALID_SUBJECT`/`GRANT_CAPABILITY_NOT_IN_REVISION`/`GRANT_VERSION_NOT_PUBLISHED` | `GRANT_DRAFT_CREATED` |
| G-T2 | `DRAFT → PENDING_APPROVAL` | 提交审批 | 命令 `G-04` + SEC `createApproval` | payloadHash 计算成功；kind 注册 | 同事务建审批；`activation_state=N/A`（激活未开始）；返回 `approvalStatus=PENDING` | `APPROVAL_KIND_UNKNOWN`/`IDEMPOTENT_CONFLICT` | `GRANT_SUBMITTED` |
| G-T3 | `PENDING_APPROVAL → PENDING_APPROVAL`（审批通过） | 回执前的中间态 | 事实：`approval.decided.v1` | approval APPROVED + payloadHash MATCH | `activation_state=ACTIVATION_PENDING`；**不置 ACTIVE**；等待回执 | — | `GRANT_ACTIVATION_PENDING` |
| G-T4 | `PENDING_APPROVAL → ACTIVE` | 回执成功 | 事实：`market.activation.receipt.v1` outcome=ACTIVE | 回执有效；`subjectId=grantId`；payloadHash 一致；Grant 仍 PENDING_APPROVAL；未撤销 | `status=ACTIVE`；`activation_state=ACTIVE`；写 `effectiveAt` | `ACTIVATION_RECEIPT_*` | `GRANT_ACTIVATED` |
| G-T5 | `PENDING_APPROVAL → PENDING_APPROVAL`（失败） | 回执 FAILED | 事实 | 回执有效 | `activation_state=ACTIVATION_FAILED`；`failureCode` | — | `GRANT_ACTIVATION_FAILED` |
| G-T6 | `PENDING_APPROVAL → PENDING_APPROVAL`（丢失） | deadline 过期 | 事实（SEC sweeper） | 无有效回执 | `activation_state=RECEIPT_LOST` | — | `GRANT_ACTIVATION_RECEIPT_LOST` |
| G-T7 | `PENDING_APPROVAL → DRAFT` | 审批失败/参数变化 | 命令撤回 / 事实 EXPIRED/INVALIDATED | 仅未激活 | `activation_state=PARAM_CHANGED`（仅 INVALIDATED 时） | `GRANT_APPROVAL_PAYLOAD_MISMATCH` | `GRANT_RETURNED_DRAFT` |
| G-T8 | `PENDING_APPROVAL → REJECTED` | 审批驳回 | 事实 | — | — | — | `GRANT_REJECTED` |
| G-T9 | `ACTIVE → REVOKED` | 撤销/岗位失效/租户停用 | 命令 `G-05` / 批量 item | CAS + revision；可重入 | 失效 Lease/ToolGrant + epoch+1（下游）；`revokedAt/By/Reason` | `GRANT_CONCURRENT_STATE` | `GRANT_REVOKED` |
| G-T10 | `ACTIVE → EXPIRED` | 到期 | 事实（定时） | `expiresAt<=now` | 新会话拒绝 | — | `GRANT_EXPIRED` |
| G-T11 | `ACTIVE → SUPERSEDED` | 新 Grant 生效 | 命令/事实 | 同主体 + 同 listing revision + 新 Grant ACTIVE | 旧会话不热切换 | `GRANT_CONCURRENT_STATE` | `GRANT_SUPERSEDED` |
| G-T12 | `PENDING_APPROVAL → PENDING_APPROVAL`（重试激活） | 重试命令 | 命令 `POST /agent-grants/{id}/retry-activation` | approval APPROVED；payloadHash 一致；activation ∈ {ACTIVATION_FAILED, RECEIPT_LOST} | 不新建 approval；MKT 重新激活；`attempt+1` | `GRANT_NOT_RETRYABLE` | `GRANT_ACTIVATION_RETRIED` |

### 2.4 并发

- 撤销与激活并发：撤销先执行（`status=REVOKED`），回执到达时 CAS 失败 → 回执置 `ACTIVATION_FAILED`（`failureCode=GRANT_CONCURRENT_STATE`），**不复活**。
- 撤销与提交并发：`DRAFT/PENDING_APPROVAL` 不可撤销（`GRANT_NOT_ACTIVE`）；撤回走审批侧。
- `revision` 每次写 +1；API 返回 `ETag`。

---

## 3. AutomationSubscription 状态机

### 3.1 状态

`DRAFT / PENDING_APPROVAL / ACTIVE / PAUSED / STOPPED / EXPIRED / REJECTED / SUPERSEDED`（沿用现有契约），新增 `activation_state` 子状态。

### 3.2 状态图

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PENDING_APPROVAL: 提交审批（A-02）
  PENDING_APPROVAL --> PENDING_APPROVAL: 审批通过 → activation=PENDING
  PENDING_APPROVAL --> PENDING_APPROVAL: 回执 FAILED/LOST
  PENDING_APPROVAL --> ACTIVE: 回执 RECEIVED+ACTIVE
  PENDING_APPROVAL --> REJECTED: 驳回
  PENDING_APPROVAL --> DRAFT: 撤回/过期/失效/参数变化
  ACTIVE --> PAUSED: 手动暂停/容量保护
  PAUSED --> ACTIVE: 恢复（需重新校验审批与版本；不重新审批）
  ACTIVE --> STOPPED: 停用（立即终止运行中）
  PAUSED --> STOPPED: 停用
  ACTIVE --> EXPIRED: 到期
  PAUSED --> EXPIRED: 到期
  ACTIVE --> SUPERSEDED: 新版本订阅生效
  STOPPED --> [*]
  EXPIRED --> [*]
  REJECTED --> [*]
  SUPERSEDED --> [*]
```

### 3.3 流转表

| # | From → To | 触发 | 前置校验 | 副作用 | 失败码 | 审计 |
|---|---|---|---|---|---|---|
| A-T1 | `[*] → DRAFT` | 创建草稿 `A-01` | 模板/poolSelector/配额合法 | 生成 `templateDigest` | `SUB_TRIGGER_REJECTED` | `SUBSCRIPTION_DRAFT_CREATED` |
| A-T2 | `DRAFT → PENDING_APPROVAL` | 提交 `A-02` + `createApproval` | payloadHash 成功；kind 注册 | 同事务建审批；`activation_state=N/A`；返回 `approvalStatus=PENDING` | `APPROVAL_KIND_UNKNOWN` | `SUBSCRIPTION_SUBMITTED` |
| A-T3 | `PENDING_APPROVAL → PENDING_APPROVAL`（审批通过） | `approval.decided.v1` | APPROVED + hash MATCH | `activation_state=ACTIVATION_PENDING`；不置 ACTIVE | — | `SUBSCRIPTION_ACTIVATION_PENDING` |
| A-T4 | `PENDING_APPROVAL → ACTIVE` | 回执 ACTIVE | 回执有效；池/版本/配额二次校验通过 | 生成不可变 `market_subscription_revision` 快照；`activation_state=ACTIVE` | `EVT_POOL_NOT_FOUND`/`SUB_VERSION_NOT_PUBLISHED`（→ FAILED） | `SUBSCRIPTION_ACTIVATED` |
| A-T5 | 同 G-T5/T6 | 回执 FAILED/LOST | — | `activation_state=ACTIVATION_FAILED/RECEIPT_LOST` | — | `SUBSCRIPTION_ACTIVATION_FAILED/RECEIPT_LOST` |
| A-T6 | `PENDING_APPROVAL → REJECTED` | 驳回 | — | — | — | `SUBSCRIPTION_REJECTED` |
| A-T7 | `PENDING_APPROVAL → DRAFT` | 撤回/过期/失效/参数变化 | 未激活 | `PARAM_CHANGED`（INVALIDATED 时） | — | `SUBSCRIPTION_RETURNED_DRAFT` |
| A-T8 | `ACTIVE → PAUSED` | 命令 `A-05` | 当前 ACTIVE | 不再新建 Task；`pauseMode=DRAIN` 默认 | `SUB_NOT_ACTIVE` | `SUBSCRIPTION_PAUSED` |
| A-T9 | `PAUSED → ACTIVE` | 命令 `A-05` | 审批仍 APPROVED；版本未变；池可用 | 恢复调度 | `APPROVAL_INVALIDATED`/`SUB_VERSION_NOT_PUBLISHED` | `SUBSCRIPTION_RESUMED` |
| A-T10 | `ACTIVE/PAUSED → STOPPED` | 命令 `A-06` | — | 新任务拒绝 + 运行中立即终止（ADR-14） | `TERMINATION_IN_PROGRESS` | `SUBSCRIPTION_STOPPED` |
| A-T11 | `ACTIVE/PAUSED → EXPIRED` | 到期 | — | 新任务拒绝 | — | `SUBSCRIPTION_EXPIRED` |
| A-T12 | `ACTIVE → SUPERSEDED` | 新版本生效 | 新订阅 ACTIVE | 旧订阅停止调度 | — | `SUBSCRIPTION_SUPERSEDED` |
| A-T13 | `PENDING_APPROVAL`（重试激活） | 命令 `POST /automation-subscriptions/{id}/retry-activation` | 同 G-T12 | 不新建 approval | `SUB_NOT_RETRYABLE` | `SUBSCRIPTION_ACTIVATION_RETRIED` |

### 3.4 与 Grant 的差异

1. 订阅的 `PAUSED` 是**运行期开关**，不改变审批参数；`trigger.enabled` 可单独开关，但不得借此改触发器类型/去重键（沿用 `automation-subscription-contract.md` §4）。
2. `PAUSED → ACTIVE` 不重新审批，但必须重新校验审批仍 `APPROVED`、版本未变、池可用；否则 `409`。
3. 订阅的 `ACTIVATION_FAILED` 常见原因：池不存在/不兼容、版本不可部署、配额非法；页面需展示 `failureCode`。

---

## 4. 回执驱动的状态迁移矩阵

| 业务 status | 审批 status | 回执 | → activation_state | → 业务 status | 允许？ |
|---|---|---|---|---|---|
| `PENDING_APPROVAL` | `PENDING` | 无 | `ACTIVATION_PENDING`（仅提交后占位，不生效） | `PENDING_APPROVAL` | 是（等待审批） |
| `PENDING_APPROVAL` | `APPROVED` | `PENDING` | `ACTIVATION_PENDING` | `PENDING_APPROVAL` | 是 |
| `PENDING_APPROVAL` | `APPROVED` | `RECEIVED/ACTIVE` | `ACTIVE` | `ACTIVE` | 是 |
| `PENDING_APPROVAL` | `APPROVED` | `RECEIVED/FAILED` | `ACTIVATION_FAILED` | `PENDING_APPROVAL` | 是 |
| `PENDING_APPROVAL` | `APPROVED` | `RECEIVED/PARAM_CHANGED` | `PARAM_CHANGED` | `DRAFT` | 是（审批 INVALIDATED） |
| `PENDING_APPROVAL` | `APPROVED` | `LOST` | `RECEIPT_LOST` | `PENDING_APPROVAL` | 是 |
| `PENDING_APPROVAL` | `REJECTED` | 无 | `N/A`（或保持） | `REJECTED` | 是 |
| `REVOKED/EXPIRED/SUPERSEDED/STOPPED` | 任意 | 任意后到 | 保持 `ACTIVE` | 不变 | 是（忽略冲突 + 告警） |
| `ACTIVE` | 任意 | `FAILED` 后到 | `ACTIVE` | `ACTIVE` | **否**；冲突审计，走撤销链 |

---

## 5. 激活重试

```http
POST /api/v1/market/agent-grants/{grantId}/retry-activation
POST /api/v1/market/automation-subscriptions/{subscriptionId}/retry-activation
```

- 权限：`mkt.grant.manage` / `mkt.automation.manage`。
- 前置：`activation_state ∈ {ACTIVATION_FAILED, RECEIPT_LOST}`；审批 `APPROVED`；payloadHash 仍 MATCH；未撤销。
- 幂等：同一业务对象 + 同一 `approvalId` 并发重试 → 单飞；重复调用返回当前状态。
- 不新建 approval、不修改 payload；payload 变化必须重新审批。
- 审计：`GRANT_ACTIVATION_RETRIED` / `SUBSCRIPTION_ACTIVATION_RETRIED`。

---

## 6. 对现有 API 契约的增量

| API | 增量 |
|---|---|
| `GET /agent-grants/{id}`（G-03） | 增加 `activation: {state, receiptId, deadlineAt, failureCode, failureReason, lastQueriedAt, retryable}` |
| `GET /automation-subscriptions/{id}`（A-03） | 同上 |
| `POST /agent-grants/{id}/submit`（G-04） | 响应 `approvalId` + `status=PENDING_APPROVAL` + `activationState=N/A` + `approvalStatus=PENDING` |
| `POST /approvals/{id}/decide` | 响应 `activationState=ACTIVATION_PENDING`（Grant/订阅/Listing） |
| `GET /approvals/{id}/activation-receipt` | 见 `activation-receipt-contract.md` §5 |
| 列表筛选 | 增加 `activationState` 过滤（P01/P02 需要） |

**注意**：`activationState` 在“已提交但审批未决”时为 `N/A`（激活未开始）；审批通过后才置 `ACTIVATION_PENDING`。页面用 `approvalStatus` 区分“待审批”与“等待激活”，**不得**把提交后的 `N/A` 渲染为“等待激活”。

---

## 7. 页面有效状态（`effectiveState`，服务端计算）

| effectiveState | 条件 | 页面文案 | 禁止 |
|---|---|---|---|
| `WAITING_APPROVAL` | status=`PENDING_APPROVAL` ∧ approval=`PENDING` | 待审批 | 显示“等待激活” |
| `ACTIVATION_PENDING` | status=`PENDING_APPROVAL` ∧ approval=`APPROVED` ∧ activation=`ACTIVATION_PENDING` | 审批通过 · 等待激活 | 显示“已授权” |
| `ACTIVE` | status=`ACTIVE` | 已生效 | — |
| `ACTIVATION_FAILED` | activation=`ACTIVATION_FAILED` | 激活失败 + 原因 | 显示成功 |
| `RECEIPT_LOST` | activation=`RECEIPT_LOST` | 回执丢失 · 可按 approvalId 重查 | 显示成功 |
| `PARAM_CHANGED` | activation=`PARAM_CHANGED` | 参数变化 · 旧审批失效 | 显示 ACTIVE |
| `REJECTED` | status=`REJECTED` | 已驳回 | — |
| `REVOKED`/`EXPIRED`/`SUPERSEDED`/`STOPPED`/`PAUSED` | 对应 status | 对应文案 | — |

> 前端不得自行组合 `status + activationState` 推断；由服务端返回 `effectiveState`（服务端权威，PD 只渲染）。

---

## 8. 错误码（增量）

| 代码 | HTTP | 场景 |
|---|---|---|
| `GRANT_ACTIVATION_PENDING` | — | 内部状态，不直接返回；命令要求 ACTIVE 时用 409 |
| `GRANT_ACTIVATION_FAILED` | 409 | 命令要求已生效但激活失败 |
| `GRANT_ACTIVATION_RECEIPT_LOST` | 409 | 命令要求已生效但回执丢失 |
| `GRANT_NOT_RETRYABLE` | 409 | 当前状态不可重试激活 |
| `SUB_NOT_RETRYABLE` | 409 | 同上（订阅） |
| `ACTIVATION_SUBJECT_MISMATCH` | — | 回执 subject 与业务对象不符（内部拒收） |
| `GRANT_CONCURRENT_STATE` / `SUB_CONCURRENT_STATE` | 409 | CAS 冲突 |

> `ACTIVATION_PENDING` **不是错误**；只有“命令要求成功”的调用方用 409 表达未完成。读模型一律 200 + 状态。

---

## 9. 测试矩阵（E1/E2，本轮 NOT RUN）

| # | 起始 | 事件 | 期望 |
|---|---|---|---|
| S-01 | DRAFT | 提交审批成功 | `PENDING_APPROVAL` + activation `N/A`；获取 approvalId |
| S-02 | PENDING_APPROVAL | 审批 APPROVE | activation=`ACTIVATION_PENDING`；status 不变；**不 ACTIVE** |
| S-03 | PENDING_APPROVAL | 回执 ACTIVE | status=`ACTIVE`；activation=`ACTIVE` |
| S-04 | PENDING_APPROVAL | 回执 FAILED | status 不变；activation=`ACTIVATION_FAILED` |
| S-05 | PENDING_APPROVAL | deadline 过 | activation=`RECEIPT_LOST`；GET 200 |
| S-06 | PENDING_APPROVAL | 回执 PARAM_CHANGED | status=`DRAFT`；approval=`INVALIDATED` |
| S-07 | ACTIVE | 回执 FAILED（后到） | 不改变；冲突审计 |
| S-08 | PENDING_APPROVAL | 撤销与回执 ACTIVE 并发 | 撤销赢；不复活；回执 FAILED |
| S-09 | ACTIVATION_FAILED | 重试激活成功 | status=`ACTIVE`；不新建 approval |
| S-10 | PENDING_APPROVAL | 审批 REJECT | status=`REJECTED` |
| S-11 | ACTIVE | 到期 | status=`EXPIRED`；activation 保持 ACTIVE |
| S-12 | ACTIVE | 新 Grant 生效 | 旧 `SUPERSEDED`；新 `ACTIVE`（需新回执） |
| S-13 | PAUSED | 恢复 | `ACTIVE`；不重新审批；版本未变 |
| S-14 | PAUSED | 审批被 INVALIDATED 后恢复 | 409；不得恢复 |
| S-15 | 任意 | 回执 subjectId 不符 | 拒收；`ACTIVATION_SUBJECT_MISMATCH` |

---

## 10. 需修改的既有契约（提案，本轮不执行）

| 契约 | 修改 |
|---|---|
| `usage-grant-contract.md` §3.1 对象/§3.3 存储 | `status` 增加 `activation_state` 列；对象 JSON 增加 `activation`；`effectiveState` 服务端计算 |
| `usage-grant-contract.md` §4 | 用本文 §2 状态机替换；删除 `PENDING_APPROVAL → ACTIVE: 审批通过` 直达边 |
| `usage-grant-contract.md` §5.2 | 决策成功 → `ACTIVATION_PENDING`；ACTIVE 由回执驱动 |
| `automation-subscription-contract.md` §3.1/§3.4 | 同上；增加 `activation_state` |
| `automation-subscription-contract.md` §4/§5 | 同上；保留 PAUSED/STOPPED 语义 |
| `architecture-design-package.md` §5.1 | Grant/Subscription 不变量补“审批通过 ≠ ACTIVE” |
| `pd-sec/06` §3.1/§5 | 使用 `effectiveState`；不自行组合状态 |

---

## 11. NOT RUN / 未执行

- 未修改 `usage-grant-contract.md`、`automation-subscription-contract.md`、生产代码、Migration、PD 文件。
- 未实现状态机、CAS、回执消费、重试激活；未跑测试矩阵；未做 E1/E2/E3。
- 未 commit / push；未伪造 Human 确认。
