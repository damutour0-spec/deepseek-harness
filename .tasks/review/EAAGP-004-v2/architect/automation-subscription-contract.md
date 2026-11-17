# AutomationSubscription 契约（Event 订阅权）

- 文档状态：`proposed`（EAAGP-004-v2 阶段三技术契约草案；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：Decision Log `M-04`/`M-05`/`M-06`/`M-07`、`DD-24`/`DD-29`/`DD-30`；[product-mode-integration.md](../product-mode-integration.md) §5.3/§6.2/§7；[design-handoff.md](../design-handoff.md) §9.2
- 上游事实：`governance/src/tasks.ts`（Task 状态机 pending/running/paused/completed/failed/archived）、`governance/src/fleet-v1.ts` L455–466（TaskRun 状态机）、`governance/db/migration-v31-detailed.sql`（approvals/approval_decisions/tool_invocations/commands）
- 效力：`proposed` 契约，不是已批准接口；不得据此修改生产代码、Migration 或 SEC 注册表。
- 补丁应用：2026-11-13 已应用 `final-round/` 的 P-RG-01/02/06、P-RV-01～06、P-SB-01～07（文本级；仍为 `proposed`，见 `final-round/patch-application-2-report.md`）。

## 1. 定位

AutomationSubscription 是 **Event-driven 模式的唯一使用权凭证**：业务负责人申请一条"触发器 → 任务模板 → 执行池/标签 → 调度/配额 → 输出/失败/复核"的自动化订阅，审批通过后由调度器按负载在已注册 DSH 舰队上创建并执行 `Task(mode=EVENT)`/`TaskRun`。它不绑定单客户端（M-04），也不产生 per-user 安装。

## 2. 不变量

| ID | 不变量 |
|---|---|
| AS-INV-01 | 订阅绑定**精确版本**（ListingRevision + Release + digest）；禁止 latest，禁止静默替换（DD-24/PR-33） |
| AS-INV-02 | 订阅绑定**执行池或标签**，不绑定单客户端；调度按负载/兼容/优先级（M-04/PR-29） |
| AS-INV-03 | 订阅参数（触发器/模板/池/配额/输出/复核）变更 → 生成**待审修订**（新 `revision_no` + 新 `payloadHash`）并重新审批；**活动修订在待审修订激活前继续有效并继续派发**；**待审修订的审批**在修订被取代、撤回、过期或载荷变化时失效（不是"活动修订的旧审批失效"）；同一时刻最多一个待审修订；待审修订通过并 `activation_state=ACTIVE` 后原子切换，运行中任务不热切换 |
| AS-INV-04 | 触发器至少一次投递；任务创建**幂等去重**（`dispatchKey` 唯一），不得重复产生业务副作用（PR-29） |
| AS-INV-05 | 无容量时按策略排队 + 告警，**不得静默丢弃**；超过队列 TTL 明确拒绝并审计 |
| AS-INV-06 | 高风险任务由 PDP 判定；PEP 在**第一个外部副作用工具调用或输出投递处**阻断，`TaskRun → AWAITING_REVIEW`（挂起），复核通过后按审批绑定的 `payloadHash` + 幂等 `effectKey` 恢复执行（exactly-once）；**复核前不得发生任何外部副作用**；派发阶段**不得**设"创建即待复核"闸门（M-06/PR-31；无法挂起恢复的工具按 PR-41 逐次审批） |
| AS-INV-07 | 停用/到期/撤销：新任务拒绝，运行中任务立即终止（安全点、partial，M-07/PR-32） |
| AS-INV-08 | 订阅不拥有 Task/TaskRun 所有权：RUN 域是执行事实权威；MKT 只持有订阅与调度绑定投影 |
| AS-INV-09 | 输出必须绑定"已完成/已复核"结果；partial/待复核结果不得作为正常输出投递 |
| AS-INV-10 | **能力裁剪只减不增**：订阅 `allowedCapabilities ⊆ ListingRevision.capabilityManifest`（精确版本 + digest）；`capabilityDigest` 纳入 `payloadHash`；运行期 PEP 逐次校验，不得以缓存替代（M-02/OQ-35/G5） |
| AS-INV-11 | **主体与负责人分离**：授权主体是 SEC 同步的组织岗位/组织单元（`subject`）；`owner` 只用于联系、告警与复核职责分离比较，**不是**授权主体、不扩大能力（OQ-28/G5） |
| AS-INV-12 | **下架不追溯**：Listing 下架不终止已 ACTIVE 订阅，只禁新申请；**下架后编辑订阅等同新申请，必须拒绝**；安全吊销不受本条限制（E1） |
| AS-INV-13 | **优先级准入**：一期不接受 `P0`（向导不提供、服务端 `400 SUB_PRIORITY_NOT_ALLOWED`）；理由与开放时间见 OQ-A04（G2） |

## 3. 数据模型

### 3.1 对象定义

```json
{
  "subscriptionId": "sub.<ulid>",
  "tenantId": "tenant-a",
  "status": "DRAFT | PENDING_APPROVAL | ACTIVE | PAUSED | STOPPED | EXPIRED | REJECTED | SUPERSEDED",
  "listing": { "listingId": "lst_001", "revisionNo": 3, "revisionDigest": "sha256:..." },
  "source": { "rolePackageId": "rpkg_001", "packageDigest": "sha256:...", "releaseId": "rel_001", "releaseContentDigest": "sha256:...", "evaluationRunId": "evr_001", "evaluationDigest": "sha256:..." },
  "trigger": {
    "type": "SCHEDULE | API | MONITOR_EVENT | DATA_ARRIVAL",
    "config": { },
    "dedupKey": "supplier-risk-daily",
    "dedupWindowSeconds": 300,
    "enabled": true,
    "expiresAt": null
  },
  "taskTemplate": {
    "templateVersion": "1",
    "templateDigest": "sha256:...",
    "inputMapping": [ { "target": "input.workorderId", "from": "$.payload.workorderId", "required": true } ],
    "instructions": "对指定工单执行质量异常分析，输出风险等级与建议。",
    "outputSchemaRef": "schema.quality.anomaly-report@1.0.0",
    "contextPolicy": { "sections": ["enterprise", "domain", "work"], "maxTokens": 6000 },
    "modelProfileId": "mp.quality.default",
    "dataScopes": ["QMS-READ"],
    "purpose": "供应商质量风险日报"
  },
  "poolSelector": {
    "mode": "POOL | TAGS",
    "poolId": "pool.quality-desk",
    "fleetTags": ["plant-shanghai", "quality-desk"],
    "requiredRuntimeVersion": ">=0.2.1",
    "requiredCapabilities": ["executable", "governable"]
  },
  "dispatchPolicy": {
    "strategy": "LOAD_AWARE",
    "priority": "P2",
    "maxConcurrency": 4,
    "timeoutMs": 900000,
    "queueTtlMs": 900000,
    "retry": { "maxAttempts": 2, "backoffMs": 30000, "retryOn": ["DISPATCH_FAILED", "NODE_LOST"] }
  },
  "quotas": { "period": "DAY", "maxRuns": 200, "maxConcurrent": 4, "maxDurationMs": 1800000, "maxTokens": 2000000 },
  "outputTarget": {
    "type": "SESSION_ARTIFACT | WEBHOOK | KB_WRITE | REVIEW_QUEUE",
    "config": { "artifactRef": "space.quality.reports", "webhookRef": "wh.quality.alerts" },
    "requireCompleted": true,
    "requireReviewed": true
  },
  "failurePolicy": {
    "retry": { "maxAttempts": 2, "backoff": "EXPONENTIAL", "baseMs": 30000 },
    "deadLetter": { "enabled": true, "retentionDays": 30, "targetRef": "dlq.quality" },
    "alert": { "channels": ["console", "wecom"], "onFailureRate": 0.2, "window": 10 },
    "onPartial": "HOLD_FOR_REVIEW"
  },
  "reviewPolicy": {
    "mode": "POLICY_DRIVEN",       // POLICY_DRIVEN | ALWAYS | NEVER
    "riskThreshold": "HIGH",
    "reviewerRole": "role.quality.reviewer",
    "slaMinutes": 120,
    "onTimeout": "ESCALATE",        // ESCALATE | EXPIRE_NOT_EFFECTIVE（不建议自动通过）
    "onReject": "DISCARD | TO_SESSION"
  },
  "subject": {
    "type": "ORG_POSITION",
    "orgPositionIds": ["pos.quality.manager"],
    "orgUnitIds": [],
    "source": "SEC",
    "subjectDigest": "sha256:...",
    "subjectState": "ACTIVE"
  },
  "owner": {
    "userId": "lisi",
    "displayName": "李四",
    "contact": { "email": "lisi@example.com", "wecom": "lisi" },
    "purpose": "联系/告警/复核 SoD 比较（非授权主体）"
  },
  "listingRef": {
    "listingId": "lst_001", "revisionNo": 3, "revisionDigest": "sha256:...",
    "listingStateAtSubmit": "PUBLISHED", "listingStateAtActivation": "PUBLISHED"
  },
  "allowedCapabilities": {
    "skills":   [{ "skillId": "skill.quality.anomaly-analysis", "version": "1.4.0", "contentDigest": "sha256:..." }],
    "tools":    [{ "toolId": "tool.mes.write_workorder", "version": "2.1.0", "schemaDigest": "sha256:...", "executionMode": "CONNECTOR" }],
    "contexts": [{ "contextRef": "ctx.quality.workorder", "version": "1.0.0" }],
    "dataScopes": ["QMS-READ"]
  },
  "capabilityDigest": "sha256:...",
  "priorityClass": "P2",
  "priorityClassRequested": "P2",
  "approval": { "approvalId": "apr_...", "kind": "market-automation-subscribe", "payloadHash": "sha256:...", "status": "APPROVED" },
  "requestedBy": { "userId": "lisi", "orgPositionIds": ["pos.quality.manager"] },
  "idempotencyKey": "req-...",
  "activeRevisionNo": 1,
  "pendingRevisionNo": null,
  "activation": { "state": "ACTIVE", "receiptId": "act_...", "activatedAt": "2026-11-11T06:05:00Z" },
  "revision": 1,
  "createdAt": "2026-11-11T06:00:00Z",
  "updatedAt": "2026-11-11T06:05:00Z"
}
```

### 3.2 触发器配置（按类型）

| type | config schema | 一期建议 | 说明 |
|---|---|---|---|
| `SCHEDULE` | `{cron:"0 8 * * *", tz:"Asia/Shanghai", catchUp:false}` | **建议一期** | 定时器按租户时区解释；`catchUp=false` 表示停机错过不补跑，`true` 需去重窗口内补一次 |
| `API` | `{routeRef, authMode:"SEC_TOKEN", rateLimitPerMinute}` | **建议一期** | 外部系统调 `POST /api/v1/market/triggers/{triggerId}:fire`，带签名/token；幂等键由调用方提供 |
| `MONITOR_EVENT` | `{sourceRef, eventType, filter}` | 二期（OQ-32 待定） | 接企业监控/告警事件总线 |
| `DATA_ARRIVAL` | `{dataSourceRef, pathPattern, settleSeconds}` | 二期（OQ-32 待定） | 数据到达事件；需防抖与重放保护 |

- **一期范围**：OQ-32 由 Human + Architect 决定；本文**建议 SCHEDULE + API 先行**，MONITOR_EVENT/DATA_ARRIVAL 作为扩展点（配置 schema 已预留）。
- **去重**：`dispatchKey = digest({subscriptionId, triggerType, dedupKey, bucket})`；`bucket` 由类型决定：SCHEDULE 用计划时间点（精确到分钟）、API 用调用方 `idempotencyKey`、事件类用源事件 ID + dedupWindow。`market_trigger_dispatch.dispatch_key` 唯一，保证"至少一次投递、至多一次建 Task"。

### 3.3 任务模板

- `templateDigest` 覆盖 inputMapping/instructions/outputSchemaRef/contextPolicy/modelProfileId/dataScopes/purpose；模板不可原地改，改 = 新 revision + 新审批。
- `inputMapping` 使用受限 JSONPath 子集（`$.payload.*`/`$.trigger.*`/`$.context.*`），缺少 required 输入 → 该次触发 `SKIPPED_INPUT_MISSING`（审计 + 告警，不计失败重试）。
- 输出按 `outputSchemaRef` 校验；不合法 → `OUTPUT_SCHEMA_INVALID`，进入失败策略。

### 3.4 存储（建议，Migration 未编写）

```text
market_subscription
  subscription_id TEXT PK
  tenant_id TEXT NOT NULL
  status TEXT NOT NULL
  listing_id TEXT NOT NULL
  revision_no INT NOT NULL
  revision_digest TEXT NOT NULL
  source_json JSONB NOT NULL
  trigger_json JSONB NOT NULL
  template_json JSONB NOT NULL
  template_digest TEXT NOT NULL
  pool_selector JSONB NOT NULL
  dispatch_policy JSONB NOT NULL
  quotas JSONB NOT NULL
  output_target JSONB NOT NULL
  failure_policy JSONB NOT NULL
  review_policy JSONB NOT NULL
  approval_id TEXT
  approval_kind TEXT NOT NULL DEFAULT 'market-automation-subscribe'
  approval_payload_hash TEXT NOT NULL
  requested_by JSONB NOT NULL
  idempotency_key TEXT NOT NULL
  revision INT NOT NULL DEFAULT 1
  active_revision_no INT
  pending_revision_no INT
  activation_state TEXT NOT NULL DEFAULT 'N/A'  -- N/A|ACTIVATION_PENDING|ACTIVE|ACTIVATION_FAILED|RECEIPT_LOST|PARAM_CHANGED
  effective_at TIMESTAMPTZ
  -- 约束：UNIQUE (subscription_id) WHERE pending_revision_no IS NOT NULL（同一时刻 ≤1 个待审修订）
  stopped_at TIMESTAMPTZ
  stop_reason TEXT
  created_at/updated_at
  UNIQUE (tenant_id, idempotency_key)
market_subscription_revision   -- 每次提交审批的不可变快照（payloadHash 绑定）
  subscription_revision_id TEXT PK
  subscription_id TEXT NOT NULL
  revision_no INT NOT NULL
  payload_hash TEXT NOT NULL
  payload JSONB NOT NULL
  approval_id TEXT
  revision_state TEXT NOT NULL   -- DRAFT|PENDING_APPROVAL|APPROVED_PENDING_ACTIVATION|ACTIVE|REJECTED|EXPIRED|SUPERSEDED
  activated_at TIMESTAMPTZ
  superseded_at TIMESTAMPTZ
  created_by TEXT
  created_at
  UNIQUE (subscription_id, revision_no)
market_trigger_dispatch        -- 触发去重/调度记录
  dispatch_key TEXT PK
  subscription_id TEXT NOT NULL
  trigger_type TEXT NOT NULL
  scheduled_at TIMESTAMPTZ
  fire_at TIMESTAMPTZ
  status TEXT NOT NULL DEFAULT 'QUEUED'  -- QUEUED|DISPATCHED|DUPLICATE|SKIPPED|REJECTED
  task_id TEXT
  dispatch_decision JSONB
  created_at
market_task_binding            -- 与 RUN 域 Task/TaskRun 的关联投影
  task_id TEXT PK
  subscription_id TEXT
  grant_id TEXT
  mode TEXT NOT NULL  -- SESSION|EVENT
  trigger_ref TEXT
  dispatch_decision JSONB
  review_state TEXT
  termination_json JSONB
  created_at/updated_at
```

> `Task`/`TaskRun` 权威仍在 RUN 域现有表（`governance/db/migration-v31-node.sql` 的 `task_run`、`schema.sql` 的 `task`）；MKT 不复制执行状态，只存绑定投影。若要给 `task` 增加 `mode` 列，属于**跨域共享契约变更**，必须单独 ADR + Manager 协调（本文件只提案，不写 Migration）。

## 4. 状态机

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PENDING_APPROVAL: 首次提交(market-automation-subscribe)
  PENDING_APPROVAL --> PENDING_APPROVAL: 审批 APPROVED → activation_state=ACTIVATION_PENDING（不置 ACTIVE）
  PENDING_APPROVAL --> ACTIVE: 回执 ACTIVE（activation_state=ACTIVE）
  PENDING_APPROVAL --> DRAFT: 撤回/审批 EXPIRED/INVALIDATED/PARAM_CHANGED（仅无活动修订时；旧审批失效）
  PENDING_APPROVAL --> REJECTED: 驳回
  ACTIVE --> ACTIVE: 编辑 → 生成待审修订(pendingRevisionNo=N+1，活动修订继续派发)
  ACTIVE --> ACTIVE: 待审修订审批 APPROVED → activation_state=ACTIVATION_PENDING（活动修订不变）
  ACTIVE --> ACTIVE: 回执 ACTIVE → **切换点**：activeRevisionNo←待审、旧修订 SUPERSEDED、pending 清空（原子 CAS）
  ACTIVE --> ACTIVE: 待审修订驳回/过期/激活失败 → 丢弃待审修订，活动修订不受影响
  ACTIVE --> PAUSED: 手动暂停/容量保护
  PAUSED --> ACTIVE: 恢复(需重新校验审批与版本)
  ACTIVE --> STOPPED: 停用(立即终止运行中任务；待审修订一并丢弃)
  PAUSED --> STOPPED: 停用
  ACTIVE --> EXPIRED: 订阅到期
  PAUSED --> EXPIRED: 到期
  ACTIVE --> SUPERSEDED: 新版本订阅生效（整条订阅被取代，非修订切换）
  STOPPED --> [*]
  EXPIRED --> [*]
  REJECTED --> [*]
  SUPERSEDED --> [*]
```

- `PAUSED`：不再新建 Task；已排队任务可选择 `DRAIN`（默认，允许队列内已受理任务执行完）或 `CANCEL_QUEUED`（显式取消）。策略字段建议 `pauseMode`，默认 `DRAIN`。
- `STOPPED`/`EXPIRED`：新任务拒绝 + 运行中立即终止（M-07）。
- 审批后 `trigger.enabled` 可单独开关（运行期开关，不改变审批参数），但**开关状态变化需审计**，不允许借此改变触发器类型/去重键。
- **修订级状态与订阅级状态分离**：`market_subscription_revision.revision_state` 独立流转；订阅 `status=ACTIVE` 期间可能同时存在一个 `pendingRevisionNo`。页面用 `effectiveState`（服务端计算）展示"已生效版本 / 待审版本"，不得用 `status` 推断是否存在待审修订。
- **删除**任何"编辑 ACTIVE 订阅导致活动修订停跑/旧审批作废"的实现（与 E2 冲突）。

## 5. 审批契约（`market-automation-subscribe`）

```text
proposal = { schemaVersion:"eaagp.subscription-proposal/v1.1", tenantId,
             subject + subjectDigest, owner,
             listing + listingRef{revisionNo,revisionDigest},
             source, trigger, taskTemplate + templateDigest,
             allowedCapabilities + capabilityDigest,
             priorityClass, poolSelector, dispatchPolicy,
             quotas, outputTarget, failurePolicy, reviewPolicy }
payloadHash = digest(proposal)
```

- **能力裁剪进审批**：`allowedCapabilities` 四维独立、默认最小集；`capabilityDigest` 与 `payloadHash` 绑定，批后加能力 = 新待审修订（P2）。
- **主体与负责人**：审批待办展示主体（岗位/单元）与负责人；`owner.userId` 不得作为审批人（SoD）；主体必须 ⊆ 申请人所属范围。
- **下架**：`listingStateAtSubmit` 必须为 `PUBLISHED`；下架后编辑/新申请一律 `409 SUB_LISTING_UNLISTED`。
- **P0**：`priorityClass=P0` 一律 `400 SUB_PRIORITY_NOT_ALLOWED`。
- SEC `kind=market-automation-subscribe`；审批待办展示：触发器类型与频率、执行池/标签、并发/配额、输出目标、失败/复核策略、风险声明、来源证据。
- 审批通过 → 订阅 ACTIVE；MKT 生成不可变 `market_subscription_revision` 快照。
- **风险分级**：由 PDP 依据 `listing.riskProfile` + 模板动作 + 输出目标判定；高风险（外部写、批量通知、凭证类动作）→ `reviewPolicy.mode` 至少 POLICY_DRIVEN 且 SLA 必填。
- 现状差距：`approvals` 表已有 `approval_type`/`payload_hash`/`expires_at`，但**无创建 API 与 payloadHash 决策校验**（`governance/src/v1.ts` L364–377）。本文件只提案扩展。

## 6. 调度与执行链路（摘要，详见 scheduling-and-capacity.md）

```text
触发器命中
 → 生成 dispatchKey（幂等）→ insert market_trigger_dispatch(QUEUED)
 → 调度器：检查订阅 ACTIVE/配额/池状态（P11）/容量/兼容；PDP 只给 reviewHint（提示，不作闸门）
   ├─ 可派发 → 创建 Task(mode=EVENT) + TaskRun(RUNNING)（绑定固定 Release/Artifact/ContextSnapshot/subscriptionRevision）
   ├─ 无容量/池不可派发 → 保持 QUEUED（≤queueTtlMs）+ 告警
   └─ 超 TTL/配额 → REJECTED（明确错误 + 审计/告警），不静默丢弃
 → 节点轮询执行（复用现有 Assignment/节点协议）
 → PEP 闸门（副作用/生效前）：
   ├─ 命中第一个外部副作用工具调用或输出投递 → 建 ReviewGate、挂起、TaskRun → AWAITING_REVIEW
   │    （复核前**不产生任何外部副作用**；释放槽位与 Lease，见 scheduling §3.4）
   ├─ 复核通过 → 按 payloadHash + effectKey 恢复被挂起调用/投递（exactly-once）→ TaskRun → RUNNING
   ├─ 复核驳回 → 不执行、不投递；TaskRun → TERMINATED（reason=REVIEW_REJECTED）
   └─ 复核超时 → onTimeout（ESCALATE 升级，不自动通过）；硬截止 → TERMINATED（REVIEW_EXPIRED_NOT_EFFECTIVE）
 → 结果：COMPLETED / FAILED / TERMINATED / AWAITING_REVIEW / TERMINATED_UNCERTAIN → 输出按 outputTarget 投递
```

## 7. 配额与限流

| 配额 | 维度 | 超限行为 |
|---|---|---|
| `maxConcurrent` | 订阅 + 池 + 租户 | 排队；超过数倍排队上限 → 拒绝 `SUB_QUOTA_EXCEEDED` |
| `maxRuns/period` | 日/周/月 | 拒绝新触发，告警；不影响运行中 |
| `maxDurationMs` | 单 TaskRun | 到时终止（安全点），标记 `TIMEOUT_PARTIAL` |
| `maxTokens` | 模型用量（若可观测） | 到时/到时预算 → 终止或降级（OQ 由成本策略决定，建议终止） |
| 池容量 | 池/标签 | 排队 + 告警；扩容是运维动作（一期不自动扩缩，见 OQ-34） |

- 配额判定在**创建 Task 前**（调度器）与**工具调用前**（PEP）双层执行；调度器判定基于计数缓存，最终以 DB 条件更新收敛，避免并发超发。

## 8. 输出契约

| type | 语义 | 生效条件 |
|---|---|---|
| `SESSION_ARTIFACT` | 写入空间/Artifact 引用 | 结果 COMPLETED（且 `requireReviewed` 时已复核） |
| `WEBHOOK` | 调外部 webhook（签名头） | 同上；失败进入 deadLetter |
| `KB_WRITE` | 写知识库（走 KCX 治理写入） | 同上；需二次授权（不默认允许） |
| `REVIEW_QUEUE` | 仅投递到人工复核队列 | 结果 AWAITING_REVIEW；复核后另投 |

- `partial`/`TERMINATED`/`REJECTED` 结果**不得**按正常输出投递；只能作为"异常通知"（带 partial 标记）或进复核/死信。
- 输出投递幂等：`(taskId, outputTarget, attempt)` 唯一；重复投递返回首个回执。

## 9. 失败策略

| 场景 | 行为 | 证据 |
|---|---|---|
| 触发器投递重复 | `dispatchKey` 唯一 → 标记 `DUPLICATE`，不建 Task | dispatch 记录 |
| 输入缺失（required） | 跳过本次 + 告警（不计重试） | `SKIPPED_INPUT_MISSING` |
| 调度失败/节点失联 | **仅工具未执行（`NOT_INVOKED`）时**按 §9.1 重试（≤3 次）→ 转其他候选资源；工具已执行/结果未知 → deadLetter/补偿 | dispatchDecision + FLT 工具事件 |
| TaskRun FAILED | **仅工具未执行时**按 §9.1 重试（新 TaskRun）；工具已执行（`INVOKED`）或结果待核实（`INVOKED_RESULT_UNKNOWN`）→ deadLetter/补偿，**不自动重试** | 失败证据 + 工具事件 |
| 超时 | 终止 + `TIMEOUT_PARTIAL`；按 `onPartial` 处理；不自动重试 | partial 证据 |
| 输出失败 | 重试投递（投递层，不是执行 attempt）；超次数 deadLetter | 投递回执 |
| 订阅停用/撤销 | 新任务拒绝；运行中立即终止 | termination 证据 |
| 无容量 | 排队 + 告警；超 TTL 拒绝 | `EVT_NO_CAPACITY` |
| 复核超时 | 按 `onTimeout`（建议 ESCALATE → 过期不生效），不自动通过 | ReviewTask 证据 |

### 9.1 重试分类（G3 / TC-AUTO-02）

> 本节为 2026-11-13 补充（`decisions/task-cards-2026-11-13.md` TC-AUTO-02）；调度侧硬规则见 [scheduling-and-capacity.md](./scheduling-and-capacity.md) §3.8；工具是否已执行以 FLT 工具事件为准（`NOT_INVOKED` / `INVOKED_RESULT_UNKNOWN` / `INVOKED`）。

**租户级角色（D-14）**：`automation-operator` 是**租户级**角色。AUTO 变更端点从认证上下文取唯一/default tenant，不得由请求体/查询参数自报；跨租户对象返回 404；`ttl-sweep` 只处理本租户。

| 场景 | 可否自动重试 | 可否人工重试 | 说明 |
|---|---|---|---|
| 派发/执行前失败（`EVT_DISPATCH_FAILED`、`EVT_NODE_LOST`、`EVT_DISPATCH_LEASE_EXPIRED`、`EVT_CANDIDATE_RACE`）且工具未执行 | ✓，最多 3 次 | ✓ | 同 `dispatch_key`、`attempt_no+1`、新 `market_dispatch_attempt` + 新 TaskRun；重新候选；使用当前 ACTIVE revision |
| 工具已执行但失败（有 FINISHED，`tool_state=INVOKED`） | ✗ | ✗ | 进死信/补偿；不自动重试 |
| 结果待核实（有 STARTED、无 FINISHED，`INVOKED_RESULT_UNKNOWN`） | ✗ | ✗ | **永不重试/重放**；进死信，人工核实/补偿 |
| 池状态拒绝（`EVT_POOL_*`） | ✗ | ✗ | 终态；DRAINING payload 保留 30 天，待池恢复后重新触发/重放 |
| TTL/配额/输入/订阅非 ACTIVE | ✗ | ✗ | 终态；重新触发或回 MKT 修复 |
| 复核/终止类（`EVT_REVIEW_*`、`TERMINATED_*`） | ✗ | ✗ | 按复核/终止链处理 |

- 自动重试上限 **3 次（不含首次派发；`attempt_no ≤ 4`）**；每次重试都由 RUN 新建 TaskRun；超限转死信。
- 死信归 AUTO；死信**不可关闭**，不自动重放；人工重放保留原 `dispatchKey`/`eventId`，`attemptNo+1`，使用当前 ACTIVE revision。
- 不新建 outbox/第二套调度器；不改表名；不碰执行池。

**死信**：保留 payload 引用、失败原因、尝试次数、任务/运行 ID、`requestId`；保留期默认 30 天（可配 7–90，到期归档不删除）；死信不自动重放，需人工"重放"动作（授权 + 审计，Action `mkt.automation.dispatch.replay` 提案）。
- **不可关闭**：一期 `failurePolicy.deadLetter.enabled` 强制 `true`；提交 `false` → `400 SUB_DEAD_LETTER_REQUIRED`（N12）。不提供"关闭死信"或"一键清空"入口。
- **重放语义**：保留原 `dispatchKey`/`eventId`，`attemptNo+1`，使用订阅**当前 ACTIVE revision**；每次重放重做候选判定（G3/P2）。

## 10. API（建议契约）

| # | 方法/路径 | 用途 | Action（提案） | 幂等 |
|---|---|---|---|---|
| A-01 | `POST /automation-subscriptions` | 创建草稿 | `mkt.automation.subscribe` | Idempotency-Key |
| A-02 | `POST /automation-subscriptions/{id}/submit` | 提交审批 | `mkt.automation.subscribe` | 幂等 |
| A-03 | `GET /automation-subscriptions` / `{id}` | 列表/详情（含 revision 历史、状态） | `mkt.automation.read` | 只读 |
| A-04 | `PUT /automation-subscriptions/{id}` | 编辑：ACTIVE → **生成待审修订**（活动修订继续运行，返回 `202 {pendingRevisionNo, approvalId}`）；无活动修订 → 覆盖草稿（旧审批 INVALIDATED）；已有待审修订 → `409 SUB_PENDING_REVISION_EXISTS` | `mkt.automation.manage` | CAS（`expectedRevision`） |
| A-04a | `POST /automation-subscriptions/{id}/revisions/{revisionNo}/withdraw` | 撤回待审修订（活动修订不变） | `mkt.automation.manage` | 幂等 |
| A-04b | `GET /automation-subscriptions/{id}/revisions` | 修订历史（含 `revisionState`/`activationState`/`payloadHash`） | `mkt.automation.read` | 只读 |
| A-05 | `POST /automation-subscriptions/{id}/pause` / `resume` | 暂停/恢复 | `mkt.automation.manage` | 幂等 |
| A-06 | `POST /automation-subscriptions/{id}/stop` | 停用（立即终止运行中） | `mkt.automation.manage` | 幂等 |
| A-07 | `POST /triggers/{triggerId}:fire` | API 触发（外部系统） | `mkt.automation.trigger` | 调用方幂等键 |
| A-08 | `GET /automation-runs` / `{taskId}` | 运行监控（调度决策/状态/复核） | `mkt.automation.read` | 只读 |
| A-09 | `POST /automation-runs/{taskId}/terminate` | 人工终止 | `mkt.automation.terminate` | 幂等 |
| A-10 | `GET /review-tasks` / `POST /review-tasks/{id}/decide` | 复核队列/决策 | `mkt.automation.review` | 决策 nonce |

**错误码**

| 代码 | HTTP | 含义 |
|---|---|---|
| `SUB_NOT_ACTIVE` | 403 | 订阅非 ACTIVE（DRAFT/PAUSED/STOPPED/EXPIRED） |
| `SUB_QUOTA_EXCEEDED` | 429 | 配额超限 |
| `SUB_VERSION_NOT_PUBLISHED` | 409 | 版本不可用 |
| `SUB_TRIGGER_REJECTED` | 409 | 触发类型一期不支持/配置非法 |
| `SUB_DUPLICATE_TRIGGER` | 200/409 | 幂等重复（返回首个 dispatch） |
| `EVT_NO_CAPACITY` | 503/202 | 无容量排队或拒绝（按策略） |
| `EVT_QUEUE_TTL_EXCEEDED` | 503 | 排队超时拒绝 |
| `EVT_POOL_NOT_FOUND` / `EVT_POOL_INCOMPATIBLE` | 409 | 池/标签无匹配兼容资源 |
| `REVIEW_REQUIRED` | 202 | 已受理，等待复核 |
| `REVIEW_SLA_EXCEEDED` | 409 | 复核超时，结果不生效 |
| `TERMINATION_IN_PROGRESS` | 409 | 已在终止流程 |
| `SUB_PENDING_REVISION_EXISTS` | 409 | 已存在待审修订（同一时刻最多一个）；需先撤回或等待结果 |
| `SUB_REVISION_CONFLICT` | 409 | 修订 CAS 冲突（`expectedRevision`/`pendingRevisionNo` 不符） |
| `SUB_REVISION_NOT_PENDING` | 409 | 目标修订不是待审状态（撤回/激活幂等冲突） |
| `SUB_REVISION_ACTIVATION_FAILED` | 409 | 待审修订回执失败，已丢弃；活动修订仍在运行 |
| `REVIEW_GATE_UNSUPPORTED` | 409 | 该工具声明 `PRE_APPROVAL_ONLY` 或 `portable=false` 且原资源不可用，无法挂起后恢复 |
| `REVIEW_CHECKPOINT_LOST` | 409 | 检查点缺失/digest 不符/不可迁移，恢复被拒 |
| `REVIEW_GATE_EXPIRED` | 409 | 超 `reviewMaxHold`，结果不生效 |
| `REVIEW_BACKLOG_FULL` | 503/202 | 待复核数量超上限，拒绝新派发（不静默排队） |
| `REVIEW_PRE_APPROVAL_TIMEOUT` | 408 | 逐次审批（PR-41）超时，该次调用失败 |
| `REVIEW_RESUME_DENIED` | 403 | 恢复门禁失败（订阅/授权/资源/配额），运行终止 |
| `SUB_CAPABILITY_OUT_OF_SCOPE` | 409 | 裁剪项不在 ListingRevision 能力清单/版本不符 |
| `SUB_CAPABILITY_MISSING` | 400 | `allowedCapabilities`/`capabilityDigest` 缺失或 digest 不符 |
| `SUB_SUBJECT_INVALID` | 400 | 主体为空/类型不符/超出申请人所属范围/非 SEC 来源 |
| `SUB_SUBJECT_POSITION_INACTIVE` | 403 | 主体岗位失效（新派发拒绝；状态变更待 N10 拍板） |
| `SUB_OWNER_REQUIRED` | 400 | 缺负责人用户 |
| `SUB_LISTING_UNLISTED` | 409 | Listing 已下架：新申请/编辑订阅一律拒绝 |
| `SUB_PRIORITY_NOT_ALLOWED` | 400 | 请求 P0（一期不开放） |
| `SUB_DEAD_LETTER_REQUIRED` | 400 | `deadLetter.enabled=false`（不允许关闭） |
| `CAPABILITY_NOT_GRANTED` | 403 | 运行期工具/技能/上下文/数据范围不在能力子集 |
| `CAPABILITY_DRIFT` | 409 | `capabilityDigest` 与审批载荷不一致 |

## 11. 审计与证据

- 订阅审批、revision 变更、暂停/恢复/停用、触发命中/去重/跳过、调度决策、任务创建、复核、输出投递、死信、终止、配额告警全部审计。
- 调度决策证据（`dispatchDecision`）：候选资源列表、过滤原因、评分、最终选择、池容量快照、时间戳，供 P18 运行监控与 QA 复核。
- 结果证据：TaskRun 输出引用 + 签名/hash；复核结论 + 复核人。

## 12. 开放决策

| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| OQ-32 | 一期触发类型 | SCHEDULE + API 先行；MONITOR_EVENT/DATA_ARRIVAL 二期（配置已预留） | Human + Architect |
| OQ-33 | 高风险复核判定/复核人/SLA/超时/驳回影响 | riskProfile+动作+输出目标 → PDP；`onTimeout=ESCALATE→过期不生效`；驳回可转会话 | Human + SEC |
| OQ-34 | 无容量策略 | 排队（≤queueTtl）+ 告警 + 超时拒绝；一期不自动扩缩容 | Human + Architect |
| OQ-31 | `market-install` 历史兼容 | 历史订阅/快照只读；新订阅不写旧对象 | Manager + SEC |
| DD-31 | 部分结果策略 | partial 不投递为正常输出；进复核/死信 | Human（PENDING） |
| N10 | 订阅主体岗位失效处理 | 过渡口径 C（只阻断新派发 + 告警）；A/B 待 Human | Human + SEC + MKT |
| N12 | 死信不可关闭；重放 Action 命名 | 强制 true；重放用 `mkt.automation.dispatch.replay`（提案） | Human + SEC |
| 新 | 订阅 `subject.type=ORG_UNIT` 的容量/配额归属（按单元聚合？） | 一期只做主体声明，不按单元聚合配额 | Architect + MKT |

## 13. 追溯

| 决策/需求 | 落点 |
|---|---|
| M-04 池/标签动态分配 | AS-INV-02、§3.1 poolSelector |
| M-05 审批 kind | §5 |
| M-06 高风险复核 | AS-INV-06、§3.1 reviewPolicy、§9 |
| M-07 停用立即终止 | AS-INV-07、§4 |
| DD-24 固定版本 | AS-INV-01 |
| DD-29/30 两级 Manifest/8 步 | 订阅审批后按 Session 线路解析 ReleaseManifest（Event 复用同一 SessionManifest 由调度器发起） |
| PR-29/31/32/33 | §2、§8、§9 |
| REQ-MKT-006/007/008/009/010 | 固定版本、幂等、部署分离、授权分离、审计 |

## 14. NOT RUN / 待验证

- `NOT RUN`：未实现调度器/触发器/订阅 API；未创建表；未执行任何 Event 链路。
- 待验证：现有 `tasks.ts` 的 `task` 表缺少 `mode`/`subscription_id` 字段（需跨域扩展提案）；`fleet-v1.ts` TaskRun 状态机没有 `AWAITING_REVIEW`/`TERMINATION_*`，需 RUN 域同步扩展；NATS 事件总线可用于触发（`nats.ts` 存在，未验证生产可用性）。
