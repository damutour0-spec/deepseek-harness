# P1 复核闸门修订：副作用/生效前闸门 + 挂起/恢复 + 占槽方案

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 来源：`decisions/consolidated-summary.md` §3.6（C2）/§3.8（D3）/§6 P1；`decisions/adopted-decisions.md` C2、D3、N6；`decision-log.md` M-06（CONFIRMED）、OQ-33（Human A）；`functional-spec.md` PR-31/PR-41
- 修订对象：`automation-subscription-contract.md` §2 AS-INV-06、§6、§10 错误码；`scheduling-and-capacity.md` §2、§3
- 边界：**只写本文件**；不改生产代码/Migration/SEC 注册表/PD 文件/`docs/adr`/架构基线；不 commit/push；不伪造 Human 确认。
- Hunk 所有权：`scheduling-and-capacity.md` §2 **未被 P37/P38/B7/B8 任何补丁占用**（见 `b4-b7-b8/integration-of-f37-f38.md` §1），本文件独占；`automation-subscription-contract.md` 本轮前无补丁，亦由本文件独占。

---

## 0. 一句话结论

把"复核闸门"从**创建即待复核**（派发阶段把 `TaskRun` 建为 `AWAITING_REVIEW`）改为**副作用/生效前闸门**：派发不因风险高而改变 `TaskRun` 状态；`TaskRun` 正常进入 `RUNNING`，由 **PEP 在第一个外部副作用工具调用或输出投递处**阻断、写入 `ReviewGate` 并挂起、`TaskRun → AWAITING_REVIEW`；复核通过后**按审批绑定的 `payloadHash` + 幂等 `effectKey` exactly-once 恢复**，驳回则被挂起动作**不执行、不投递**。复核期间**默认释放执行槽位与 Lease，改挂 `ReviewHold`**（方案 A，推荐）；`Lease` 因 TTL 上限（300s）在物理上无法长期占用，这是选 A 的硬理由。

---

## 1. 冲突原文（已核实）与目标语义

| 位置 | 原文 | 与采纳决策的冲突 |
|---|---|---|
| `automation-subscription-contract.md` §6 L232 | `├─ 需要复核 → 创建 Task/TaskRun 状态 AWAITING_REVIEW（PEP 阻断副作用），复核通过后转 RUNNING` | 把"需要复核"当成**派发条件**，等于通用"创建即待复核"闸门 |
| `scheduling-and-capacity.md` §2 L45–47 | `else 需人工复核 / SCH->>RUN: 创建TaskRun(AWAITING_REVIEW)，PEP阻断副作用 / Note: 复核通过后转RUNNING` | 同上；且与"复核前不得产生外部副作用"混为一谈（阻断点未定义在执行链路中） |
| `scheduling-and-capacity.md` §2 L59 | `**复核闸门**：需要复核的任务在 RUN 域以 AWAITING_REVIEW 存在；PEP 阻止副作用；复核通过后由调度器触发 RUNNING` | 派发即 `AWAITING_REVIEW`，无挂起点/恢复点定义 |
| `automation-subscription-contract.md` §2 AS-INV-06 L23 | `高风险任务先 PDP 判定 → 需复核时 AWAITING_REVIEW，PEP 阻断下游副作用，复核通过后结果才生效` | 语义方向对，但"何时进入 AWAITING_REVIEW"未定义，被实现为创建即待复核 |

**目标语义（C2 原文）**：PDP 判定高风险 → **PEP 在第一个外部副作用工具调用或输出投递处阻断** → `AWAITING_REVIEW` → 通过后**按 `payloadHash` 执行被挂起的调用或投递**。复核前**任何外部副作用都不得发生**（PR-31、AS-INV-06）。**不设**通用"创建即待复核"闸门。无法挂起后恢复的工具按 **PR-41 逐次审批**作为例外。

**边界划清（关键）**：
- "复核"≠"执行前审批"。前者发生在**执行链路中途**（已读、已推理、未写），后者发生在**动作发起前**（同步阻塞，无挂起）。
- PDP 的风险判定**不改变**派发结果；它只决定"该运行的哪个动作点会被 PEP 拦下"。

---

## 2. 闸门模型（ReviewGate）

### 2.1 闸门点（`gatePoint`）

| gatePoint | 触发条件 | 阻断对象 | 是否允许继续推理/只读 |
|---|---|---|---|
| `TOOL_CALL` | 工具 `effectClass=EXTERNAL_WRITE \| DEVICE \| CREDENTIAL \| BULK_NOTIFY`（由 ToolRegistry 声明 + PDP 判定为 HIGH） | 该次工具调用 | 允许（只读工具/模型轮次可继续，直到下一个外部副作用） |
| `OUTPUT_DELIVERY` | `outputTarget` 为 `WEBHOOK \| KB_WRITE \| EXTERNAL_DELIVERY`，或 `outputTarget.requireReviewed=true` | 结果投递 | 结果已生成，但不落外部 |
| `PER_INVOCATION`（PR-41 例外） | 工具无法挂起后恢复（`reviewTiming=PRE_APPROVAL_ONLY`） | 该次调用**之前**的同步审批 | 不进入本闸门；见 §9 |

**不做闸门的动作**（明确写死，防止回潮）：读、检索、模型推理、写入本会话私有 Artifact（未投递/未外发）、内部审计写入。

### 2.2 闸门判定顺序（PEP 侧，固定）

```text
1. 该运行是否 reviewRequired（PDP 在派发时预判定，写入 run.reviewHint；仅提示，不作为闸门）
2. 当前动作是否外部副作用（同一工具的不同参数可判定不同，以参数级 effectClass 为准）
3. 是否已有同 effectKey 的 ReviewGate 或已完成副作用（幂等查询 effect ledger）
   - 已完成 → 直接返回既有结果（不重复执行）
   - 已有 gate → 复用 gate，不重复建
4. 风险等级 / PDP 判定（riskClass ≥ reviewThreshold，或 policy reviewPolicy.mode=ALWAYS）
   - 命中 → 开闸（建 ReviewGate + 挂起 + TaskRun→AWAITING_REVIEW）
   - 未命中 → 放行
5. 记录 PEP 证据（allowed/gated + gateId + policyVersion + payloadHash）
```

### 2.3 ReviewGate 对象（提案，表未建）

```json
{
  "gateId": "rgate.<ulid>",
  "tenantId": "tenant-a",
  "taskId": "tsk_...",
  "runId": "run_...",
  "dispatchKey": "sha256:...",
  "attemptNo": 1,
  "resumeCount": 0,
  "subscriptionRevision": 3,
  "gatePoint": "TOOL_CALL | OUTPUT_DELIVERY",
  "suspended": {
    "toolId": "tool.mes.write_workorder",
    "toolVersion": "2.1.0",
    "executionMode": "CONNECTOR",
    "schemaDigest": "sha256:...",
    "argsDigest": "sha256:...",
    "argsRef": "artifact.args.<id>",
    "effectKey": "sha256:...",
    "effectKeyBasis": "digest({tenantId, subscriptionId, runId, toolId, argsDigest})"
  },
  "payloadHash": "sha256:...",
  "capabilityDigest": "sha256:...",
  "policyVersion": "pol_20261101",
  "reviewRequiredReason": "PDP_HIGH_RISK | POLICY_ALWAYS",
  "checkpointRef": "ckpt.<id>",
  "checkpointDigest": "sha256:...",
  "resumeConstraints": { "portable": true, "requiredCapabilities": ["..."], "requiredDataScopes": ["QMS-READ"] },
  "status": "GATE_OPEN | AWAITING_DECISION | RESUME_PENDING | RESUMED | DENIED | VOID | EXPIRED",
  "reviewTaskId": "rvt.<ulid>",
  "createdAt": "2026-11-12T06:00:00Z",
  "slaDeadlineAt": "2026-11-12T08:00:00Z",
  "expiresAt": "2026-11-12T14:00:00Z",
  "workload": { "releasedSlot": true, "releasedLease": true, "reviewHold": true }
}
```

**硬规则**

1. `payloadHash` 是**审批绑定的订阅 proposal hash**，不是 `argsDigest`；恢复时只校验"审批载荷未变"，不重新审批参数。
2. `argsRef` 指向受限存储的**加密原文**；审计/事件只落 `argsDigest`，不落参数原文。
3. `effectKey` 是**幂等键**，必须原样作为工具调用的 `Idempotency-Key` 传给执行器（Gateway/Connector）；这是 exactly-once 的唯一保障。
4. `checkpointRef` 是可恢复检查点（模型轮次边界 + 已完成工具结果摘要 + 会话上下文摘要）；`portable=false` 表示含本地不可迁移状态（`LOCAL` 执行模式、本地文件句柄等）。
5. `status=EXPIRED` 表示闸门超过 `reviewMaxHoldMs` 未决；**不等于** TaskRun 终止；TaskRun 终止由 §7 的 `TERMINATED` 边完成（C-2）。

### 2.4 TaskRun / ReviewTask 状态

| 对象 | 状态 | 说明 |
|---|---|---|
| TaskRun | `RUNNING → AWAITING_REVIEW` | 挂起（不是终止）；执行器已释放（方案 A） |
| TaskRun | `AWAITING_REVIEW → RUNNING` | 复核通过并恢复被挂起动作 |
| TaskRun | `AWAITING_REVIEW → TERMINATED` | **仅复核结论本身**：驳回/超时未生效（`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE`；副作用未执行，`partial.isPartial` 按实际步骤） |
| TaskRun | `AWAITING_REVIEW → TERMINATION_REQUESTED` | **仅外部终止事件**：订阅 `STOPPED`/`EXPIRED`/撤销、Grant/租户撤销、资源安全失败（终止链优先；终态 `reason=SUBSCRIPTION_STOPPED`/`GRANT_REVOKED`/…） |
| ReviewTask | `PENDING / APPROVED / REJECTED / EXPIRED / CANCELLED` | 订阅停止时置 `CANCELLED`（不记复核人驳回，见 D3） |

> `TaskRun` 的完整状态图（含 `TERMINATED_UNCERTAIN`、`partial` 为标记而非状态）以 **P3** 为准；本文件只给与闸门相关的边。

> **C-1 单出口规则**：订阅停止/撤权/停用**不得**走 `AWAITING_REVIEW → TERMINATED` 直达边，必须经 `TERMINATION_REQUESTED` 进终止链（D3）。直达边只保留"复核结论本身"（驳回/超时未生效）：此时被挂起动作从未执行，无需安全点协商。

> **C-2 对象区分**：`EXPIRED` 是 `ReviewGate.status` / `ReviewTask.status` 的值，**不是** `TaskRun.status`。`TaskRun` 只有 P3 §2.2 的 8 个状态；闸门到期只改闸门/复核任务，随后由 P1 §7 的终止边落到 `TERMINATED(reason=REVIEW_EXPIRED_NOT_EFFECTIVE)`。

### 2.5 一期范围与二期前提（H-13，2026-11-13）

**结论**：一期**只做「结果投递闸门」**；C2 中「执行中副作用前的工具调用闸门」推迟到二期，单独立项。本节的边界优先于本文件其余段落中“副作用前闸门/首个外部副作用处阻断”的二期描述；一期实现不得据此在工具调用前挂起。

| 项 | 一期（本次实现） | 二期（独立立项，先实测） |
|---|---|---|
| 闸门点 | **结果投递前**：TaskRun 已完成执行，输出尚未投递 | 首个外部副作用工具调用前 |
| 判定 | PDP 高风险 → `AWAITING_REVIEW`；复核期间**不投递任何结果** | PEP 在工具调用前阻断，挂起后恢复 |
| 执行副作用 | 任务执行阶段已发生（如有）；复核只决定**是否投递** | 复核前**无外部副作用** |
| 槽位/Lease | 按 H-1 方案 A：复核期间释放执行槽位与 Lease，建立 `ReviewHold`；通过后重新取槽/租约再投递 | 同左，但需会话续接 |
| 驳回/订阅停止 | 按 D3 走终止链；`TaskRun → TERMINATED(reason=REVIEW_REJECTED/SUBSCRIPTION_STOPPED)`；结果不投递 | 同左，且被阻断工具不执行 |

**一期必须遵守**：

1. 不得把“复核前无外部副作用”作为一期承诺——一期复核发生在执行完成之后；文案与验收不得混用 C2 二期语义。
2. 结果投递必须按审批绑定的 `payloadHash` + 幂等 `effectKey` exactly-once；复核前不得投递、不得部分投递。
3. 复核期间释放槽位/Lease（H-1=A）并建立 `ReviewHold`；释放后可重新调度其他任务。
4. 驳回、订阅停止、撤销按 D3/§7 走终止链；不得用 `AWAITING_REVIEW → TERMINATED` 直达边处理外部停止。
5. 不做“运行中挂起数小时等人工”；无法挂起的本地工具按 PR-41 同步逐次审批。

**二期前提（未完成前不得开工）**：

- 先实测**会话续接**二选一：① 会话日志加密后重新打开；② 用检查点摘要开新会话、不续接原会话。
- 续接不可行或不可接受时，工具调用闸门不能依赖“挂起原会话”；需由 GW/连接器代为执行被挂起的调用（二期方案）。
- 二期只新增工具调用闸门，不改变一期结果投递闸门的语义与状态机（TaskRun 仍 P3 8 态，`AWAITING_REVIEW` 不新增状态）。

**对本文其余段落的影响**：§2.1 `gatePoint` 的 `TOOL_CALL` 值保留为二期枚举，一期只使用 `OUTPUT_DELIVERY`；§3/§4 的 suspension/resume 细节为二期复用，一期只实现“结果投递前复核 + ReviewHold + 释放槽位/租约”。

---

```text
命中闸门
 1. PEP 停止该动作（不发起外部调用）；写入/复用 ReviewGate(GATE_OPEN)
 2. 保存 checkpoint（checkpointRef + digest）；关联已完成步骤与证据
 3. TaskRun: RUNNING → AWAITING_REVIEW；写审计 REVIEW_GATE_OPENED（gateId/runId/gatePoint/effectKeyDigest）
 4. 按 §4 方案 A：释放执行槽位 + 释放 Lease（置 REVOKED，**不 bump revocationEpoch**，epoch 只表示授权被撤销）
 5. 创建 ReviewTask（PENDING）：携带 payloadHash、capabilityDigest、gatePoint、影响摘要（工具/目标/数据范围/预计副作用）
 6. 告警与计数：pendingReviews++（租户/池维度），超阈值告警
```

**挂起期间禁止**（PEP 强制）：同一 `effectKey` 的重复执行；更换参数后继续；继续投递该运行的任何输出；为同一运行开第二个 gate（一个运行同时最多一个 open gate）。

**挂起不是终止**：`partial` 不因挂起而置位；`termination` 字段不写入（避免与终止链混用）。

---

## 4. 恢复（resume）契约

```text
复核 APPROVED
 1. 校验审批绑定：gate.payloadHash == 当前订阅审批 payloadHash，且 subscriptionRevision 未变
    - 不一致 → gate VOID；不恢复；按"载荷变化"处理（订阅新待审修订 / 运行终止）
 2. 幂等预检：effect ledger 查询 effectKey
    - 已存在结果 → 不重复执行，直接把既有结果回填运行；写 audit REVIEW_RESUMED_ALREADY_EFFECTED
 3. 恢复门禁（重新判定，不复用挂起时的判定）：
    a. 订阅 ACTIVE（PAUSED 允许恢复；STOPPED/EXPIRED/撤销 → 不恢复，见 §7）
    b. Grant/授权 ACTIVE；revocationEpoch 未变
    c. 资源门禁：REGISTERED ∧ attestation 有效（安全失败按 P3 分类）
    d. 配额/容量：重新占用槽位与配额（失败 → RESUME_PENDING 重试或终止）
 4. **恢复派发（同一 `attemptNo` 内恢复；不新增 attempt、不新增 `market_dispatch_attempt` 行）**：同 `dispatchKey`/`lineageId`，`resumeCount+1`；**不热切换 revision**（使用创建时绑定的 `subscriptionRevision`）。只有 `RETRY`/`REPLAY` 才 `attemptNo+1`（C-3）。
    - portable=true：可落到任一兼容资源
    - portable=false：只允许原资源；原资源不可用 → gate.status=DENIED，TaskRun 终止（REVIEW_CHECKPOINT_LOST）
 5. 重新签发 Lease（新 sequence；遵守会话线 Lease 规则）
 6. 执行被挂起动作（携带 Idempotency-Key=effectKey）；成功后 gate RESUMED；审计事件含 `{attemptNo, resumeCount, effectKey, leaseId}`（`resumeCount` 已在步骤 4 递增，attemptNo 不变，C-3）
 7. TaskRun: AWAITING_REVIEW → RUNNING（继续后续步骤/投递）
```

**硬规则**

1. **不热切换版本**：恢复使用运行创建时绑定的 `subscriptionRevision`；只有"重试"才使用当前 ACTIVE revision（G3，见 P2）。
2. **恢复失败不等于复核失败**：`RESUME_DENIED_*` 计入运行失败，不改写复核结论。
3. **`OUTPUT_DELIVERY` 闸门的恢复**：投递幂等键 `(taskId, outputTarget, attempt)` 已有定义（订阅契约 §8），恢复时沿用。
4. **复核期间参数不可改**：改参 = 驳回 + 新派发；不得"批后改参再恢复"。
5. **复核恢复不新增 attempt（C-3）**：恢复是同一 `attemptNo` 的 resume 段；`attemptNo` 只由 `RETRY`/`REPLAY` 递增，`attemptKey` 不变；用 `resumeCount` 区分恢复次数。跨资源恢复（`portable=true`）也只更新 Assignment，不新建 attempt。

---

## 5. 占槽 / Lease 方案（N6）

### 5.1 三个方案

| 维度 | **A：释放槽位 + 释放 Lease + ReviewHold（推荐）** | B：占槽 + 占 Lease | C：混合（A 默认，短 SLA 可开 B） |
|---|---|---|---|
| 槽位 | 立即释放，待复核上限保护 | 占用，长复核直接饿死池 | A + 租户开关 |
| Lease | 释放（REVOKED，不 bump epoch），恢复时重签 | 续租（受 Lease TTL 300s 上限约束，物理上不可支持 120min SLA） | 同 A，短 SLA 时可续租 |
| 复核 SLA | 可长（默认 120min，上限 `reviewMaxHold` 建议 24h） | 必须 ≤5min，否则不可行 | 依 SLA 切换 |
| 恢复代价 | 重新门禁 + 重新候选 + 重签 Lease（本来就必须做） | 低（原地继续） | 中 |
| 主要风险 | 恢复时资源已变 → 需 portable 判定；跨资源恢复 | 长期占用导致容量不可用、排队雪崩 | 两套路径的实现/测试成本 |
| 与 PR-31 | 一致（无外部副作用） | 一致 | 一致 |
| 与 Lease TTL（300s） | 一致 | **冲突**（无法占 120min） | 部分冲突 |

**推荐 A**。理由（按强度排序）：
1. **Lease TTL 硬上限**：`resource-manifest-contract.md` §5.1 规定 Lease 默认 300s 且必须短期；复核 SLA 默认 120min。占 Lease 在契约上不可实现（除非把复核 SLA 压到 ≤5min，这与 AS `reviewPolicy.slaMinutes` 默认值冲突）。
2. **池容量与排队**：无容量即排队（OQ-34）；待复核占用执行槽位会让"排队 + 告警"的可用性承诺失效。
3. **恢复本来就要重新门禁**：撤销/epoch/证明/配额都可能在复核期间变化，原地恢复并不省掉校验。
4. **AUTO 建议一致**：AUTO 在 C2 中建议"释放槽位 + checkpoint + 待复核上限 + 告警"。

### 5.2 方案 A 的配套规则（必做，否则 A 不安全）

| # | 规则 | 默认值（A-1/A-2/A-4 仍待 Human/压测；H-1=A 已定） |
|---|---|---|
| A-1 | 待复核上限：租户 `maxPendingReviews`；池 `pendingReviewLimit = 2 × poolLogicalMax` | 租户 100；池 2× |
| A-2 | 超限行为：**拒绝新派发**（`EVT_REVIEW_BACKLOG_FULL`，503/202），**不**静默排队、**不**自动通过 | 拒绝 + 告警 |
| A-3 | 挂起保留期限：`reviewMaxHoldMs`；到期未决 → **`ReviewGate.status=EXPIRED`**（闸门到期，不生效）；**TaskRun 不置 `EXPIRED`**（仍 `AWAITING_REVIEW`），随后按 §7 复核超时行进入 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)` | 24h |
| A-4 | SLA 超时：`onTimeout=ESCALATE`（升级，不自动通过）；硬截止 = `min(slaMinutes×3, reviewMaxHold)` | 见 `reviewPolicy` |
| A-5 | 告警：`REVIEW_BACKLOG_HIGH`（P2）、`REVIEW_SLA_BREACH`（P1）、`REVIEW_GATE_EXPIRED`（P2） | — |
| A-6 | 计数权威在中心侧（DB 条件更新），不信任进程内缓存 | — |
| A-7 | 订阅 PAUSED 时复核照常（D3）；STOPPED/EXPIRED/撤销时：ReviewTask→`CANCELLED`、gate→`VOID`，运行**经 `TERMINATION_REQUESTED` 进终止链**（§7，C-1）；**不得**直达 `TERMINATED` | — |

### 5.3 决策状态（N6 → **H-1=A 已定**）

> **已定（H-1 = A，Human 2026-11-12；记录见 `decisions/adopted-decisions.md` §7）**：复核期间**释放槽位 + 释放 Lease + `ReviewHold`**。本文件按方案 A 组织；方案 B/C 仅作历史备选保留，**不再等待 Human 拍板**。若日后改选 B/C，需改 §4 的 Lease 续租与 §5.1 表格，并同步调整 `reviewPolicy.slaMinutes` 上限。
> **不代签**：`design-review-decision-table.md` 签批栏仍为空；本节只引用 `adopted-decisions.md §7` 的记录。

| 选项 | 内容 | 影响 |
|---|---|---|
| **A（已定 H-1=A）** | 释放槽位 + 释放 Lease + ReviewHold；待复核上限 + 告警 | 需实现 ReviewHold 计数与跨资源恢复（portable 判定） |
| B | 占槽 + 占 Lease | 必须把复核 SLA 压到 ≤5min；否则契约自相矛盾 |
| C | A 默认 + 租户开关 `reviewSlotHold=true`（仅 `slaMinutes ≤ 5`） | 两条路径都要验收，一期建议不做 |

---

## 6. 无法挂起后恢复的工具（PR-41 例外）

| 场景 | 处理 |
|---|---|
| 工具声明 `reviewTiming=PRE_APPROVAL_ONLY`（如持有不可释放的本地句柄、不可中断的设备会话） | **不进入 ReviewGate**；PEP 在调用前发起**同步审批**（阻塞，`REVIEW_REQUIRED` 202 + 短 SLA ≤5min）；审批通过才调用，驳回则不调用 |
| 同一工具在 `payloadHash` 绑定下可挂起 | 走 §3/§4 正常闸门 |
| 判定依据 | ToolRegistry `reviewTiming` 字段（新增）；未声明时**默认 SUSPENDABLE**，但 `executionMode=LOCAL ∧ portable=false` 时强制 `PRE_APPROVAL_ONLY`（fail-safe） |

- 逐次审批的 Action 与审计：`mkt.automation.review`（复用），事件 `REVIEW_PRE_APPROVAL_REQUESTED/DECIDED`。
- 逐次审批**不改变** `TaskRun` 状态（仍在 `RUNNING`，PEP 阻塞）；超时 → 该次调用失败（`REVIEW_PRE_APPROVAL_TIMEOUT`），按失败策略重试/死信。

---

## 7. 与终止/停用/订阅状态的交互（对齐 D3、C3）

| 事件 | 挂起中的运行（`AWAITING_REVIEW`） | 依据 |
|---|---|---|
| 订阅 `PAUSED` | 复核照常；通过后可恢复（PAUSED 只禁新派发） | D3 |
| 订阅 `STOPPED`/`EXPIRED`/撤销 | **唯一出口**：`AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED`（终态"终止·未生效"，`reason=SUBSCRIPTION_STOPPED`）；**不得**写 `AWAITING_REVIEW → TERMINATED` 直达边；被挂起动作**不执行**；ReviewTask → `CANCELLED`（不记复核人驳回）；结果只读保留 | D3、M-07、AS-INV-07/09、C-1 |
| Grant/租户撤销 | 经 `AWAITING_REVIEW → TERMINATION_REQUESTED` 进终止链（`reason=GRANT_REVOKED`/`TENANT_DISABLED`） | M-07、C-1 |
| 资源安全失败（吊销/验签失败） | `AWAITING_REVIEW → TERMINATION_REQUESTED`（终止链优先于恢复） | P3 |
| 资源时效性过期 | **不终止**；恢复时门禁失败（时效类）→ 保持 `AWAITING_REVIEW`；到 `reviewMaxHold` → **`ReviewGate.status=EXPIRED`**（TaskRun 运行态不变，仍 `AWAITING_REVIEW`）→ 按本表"复核超时"行进入 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`；**TaskRun 无 `EXPIRED` 状态** | P3 §2.2、C-2 |
| 复核驳回 | 不执行、不投递；`TaskRun → TERMINATED`（`reason=REVIEW_REJECTED`）；`partial` 按实际步骤；输出按异常通知 | 订阅 §8 |
| 复核超时（ESCALATE） | 继续升级；硬截止 → **`ReviewGate.status=EXPIRED`** → `TaskRun → TERMINATED`（`reason=REVIEW_EXPIRED_NOT_EFFECTIVE`），**不自动通过**；TaskRun 无 `EXPIRED` | OQ-33、C-2 |

> "终止·未生效"与"partial"是两个维度：未生效表示**被挂起动作未执行**；partial 表示**已完成步骤不完整**。两者可同时为真，但不得互相替代。

---

## 8. 精确补丁

### P-RG-01 `automation-subscription-contract.md` §6 调度与执行链路

**位置**：§6（L225 标题）代码块（L227–L237）。

**原文（锚点，整块）**：

```text
触发器命中
 → 生成 dispatchKey（幂等）→ insert market_trigger_dispatch(QUEUED)
 → 调度器：检查订阅 ACTIVE/配额/池容量/兼容/风险
   ├─ 无需复核且容量可用 → 创建 Task(mode=EVENT) + TaskRun（绑定固定 Release/Artifact/ContextSnapshot）
   ├─ 需要复核 → 创建 Task/TaskRun 状态 AWAITING_REVIEW（PEP 阻断副作用），复核通过后转 RUNNING
   ├─ 无容量 → 保持 QUEUED（≤queueTtlMs）+ 告警
   └─ 超 TTL/配额 → REJECTED（明确错误 + 审计/告警），不静默丢弃
 → 节点轮询执行（复用现有 Assignment/节点协议）
 → 结果：COMPLETED / FAILED / TERMINATED / AWAITING_REVIEW → 输出按 outputTarget 投递
```

**替换为**：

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

### P-RG-02 `automation-subscription-contract.md` §2 AS-INV-06

**位置**：§2 表格 `AS-INV-06` 行（L23）。

**原文**：

```text
| AS-INV-06 | 高风险任务先 PDP 判定 → 需复核时 `AWAITING_REVIEW`，PEP 阻断下游副作用，复核通过后结果才生效（M-06/PR-31） |
```

**替换为**：

```text
| AS-INV-06 | 高风险任务由 PDP 判定；PEP 在**第一个外部副作用工具调用或输出投递处**阻断，`TaskRun → AWAITING_REVIEW`（挂起），复核通过后按审批绑定的 `payloadHash` + 幂等 `effectKey` 恢复执行（exactly-once）；**复核前不得发生任何外部副作用**；派发阶段**不得**设"创建即待复核"闸门（M-06/PR-31；无法挂起恢复的工具按 PR-41 逐次审批） |
```

### P-RG-03 `scheduling-and-capacity.md` §2 时序图：删除"派发即待复核"分支

**位置**：§2 代码块（L29–L52）中 `else 需人工复核` 分支。

**原文（锚点）**：

```text
  alt 有容量且无需复核
    SCH->>RUN: 创建Task(mode=EVENT)+TaskRun(DISPATCHING)
    SCH->>Q: DISPATCHED + dispatchDecision
    RES->>RUN: 节点轮询领取，二次校验Assignment
    RES->>RUN: start/complete/fail + 证据
  else 需人工复核
    SCH->>RUN: 创建TaskRun(AWAITING_REVIEW)，PEP阻断副作用
    Note over SCH,RUN: 复核通过后转RUNNING；驳回→DISCARD/TO_SESSION
  else 无容量
    SCH->>Q: 保持QUEUED，告警
    SCH->>SCH: TTL到期→REJECTED(EVT_NO_CAPACITY)+审计
  end
```

**替换为**：

```text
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

### P-RG-04 `scheduling-and-capacity.md` §2 关键点"复核闸门"

**位置**：§2 `**关键点**`（L54–L59）第 4 条。

**原文**：

```text
- **复核闸门**：需要复核的任务在 RUN 域以 `AWAITING_REVIEW` 存在；PEP 阻止副作用；复核通过后由调度器触发 `RUNNING`。
```

**替换为**：

```text
- **复核闸门（副作用/生效前闸门）**：派发**不**因高风险而创建 `AWAITING_REVIEW`；`TaskRun` 正常进入 `RUNNING`。PDP 只给 `reviewHint`；PEP 在**第一个外部副作用工具调用或输出投递处**阻断：写 `ReviewGate` + `checkpoint`、`TaskRun → AWAITING_REVIEW`、释放槽位与 Lease（§3.4）。复核通过后按 `payloadHash` + `effectKey` 恢复被挂起动作（exactly-once）；驳回/超时未生效则**不执行、不投递**。**不设**"创建即待复核"的通用闸门；无法挂起恢复的工具按 PR-41 逐次审批（`reviewTiming=PRE_APPROVAL_ONLY`）。
```

### P-RG-05 `scheduling-and-capacity.md` §3 队列模型：追加待复核口径

**位置**：§3 `**入队规则**` 第 5 条之后。

**原文（锚点）**：

```text
5. 队列 TTL：`queueTtlMs`（默认 15 分钟）；到期 → `REJECTED`（`EVT_QUEUE_TTL_EXCEEDED`），保留 payload 引用与审计。
```

**替换为**：

```text
5. 队列 TTL：`queueTtlMs`（默认 15 分钟）；到期 → `REJECTED`（`EVT_QUEUE_TTL_EXCEEDED`），保留 payload 引用与审计。
6. **待复核不占队列**：`AWAITING_REVIEW` 的运行**不占**派发队列位与执行槽位，改记 `ReviewHold`（租户/池计数）；上限 `maxPendingReviews`（租户 100）/`2 × poolLogicalMax`（池）。超限 → 新派发 `REJECTED`（`EVT_REVIEW_BACKLOG_FULL`）+ 告警，**不静默排队、不自动通过**（N6 方案 A；若 Human 选 B/C 需按 P1 §5.1 改）。
7. **池状态对排队项**：`PAUSED`/`DRAINING`/`CLOSED` 的语义与 TTL 处理见 P11（`final-round/p11-pool-queue-semantics.md`）；本契约不重复定义。
```

### P-RG-06 错误码追加（`automation-subscription-contract.md` §10 错误码表）

**位置**：§10 `**错误码**` 表末行（`TERMINATION_IN_PROGRESS`）之后。

**原文（锚点）**：

```text
| `TERMINATION_IN_PROGRESS` | 409 | 已在终止流程 |
```

**替换为**：

```text
| `TERMINATION_IN_PROGRESS` | 409 | 已在终止流程 |
| `REVIEW_GATE_UNSUPPORTED` | 409 | 该工具声明 `PRE_APPROVAL_ONLY` 或 `portable=false` 且原资源不可用，无法挂起后恢复 |
| `REVIEW_CHECKPOINT_LOST` | 409 | 检查点缺失/digest 不符/不可迁移，恢复被拒 |
| `REVIEW_GATE_EXPIRED` | 409 | 超 `reviewMaxHold`，结果不生效 |
| `REVIEW_BACKLOG_FULL` | 503/202 | 待复核数量超上限，拒绝新派发（不静默排队） |
| `REVIEW_PRE_APPROVAL_TIMEOUT` | 408 | 逐次审批（PR-41）超时，该次调用失败 |
| `REVIEW_RESUME_DENIED` | 403 | 恢复门禁失败（订阅/授权/资源/配额），运行终止 |
```

> **错误码表合并顺序（重要）**：本表与 P2 `P-RV-06`（4 行）、P9 `P-SB-06`（10 行）改同一表尾。应用时按 **P-RV-06 → P-RG-06（本表 6 行）→ P-SB-06** 接续，视为**一次整表尾替换**；不要三次各自"追加到末行"。

---

## 9. 验收（E2 级；测试资源/测试 CA 必须标明）

1. **无创建即待复核**：`reviewHint=HIGH` 的派发仍创建 `TaskRun(RUNNING/DISPATCHING)`；在第一个外部副作用调用前 `TaskRun` 状态不为 `AWAITING_REVIEW`。
2. **零外部副作用**：挂起前无任何外部请求（用测试 Connector 计数 = 0）；PEP 证据含 `gateId`/`effectKey`。
3. **exactly-once**：通过后调用恰一次；重复 approve / 重复恢复注入 → 副作用计数仍为 1（`effectKey` 幂等）。
4. **驳回不生效**：驳回后外部调用计数仍为 0；`TaskRun=TERMINATED`、`reason=REVIEW_REJECTED`、输出未投递。
5. **超时不自动通过**：SLA/硬截止到点 → `ReviewGate.status=EXPIRED`，随后 `TaskRun=TERMINATED(reason=REVIEW_EXPIRED_NOT_EFFECTIVE)`；`TaskRun` 从不出现 `EXPIRED`；无自动通过路径。
6. **占槽**：挂起后池可用槽位恢复（`dispatchableNow` 回到挂起前）；`ReviewHold` 计数 +1；超上限新派发被拒。
7. **跨资源恢复**：`portable=true` 时原资源下线后仍能在其它兼容资源恢复；`portable=false` → `REVIEW_CHECKPOINT_LOST`。
8. **暂停 vs 停止**：`PAUSED` 复核照常可恢复；`STOPPED` 复核任务 `CANCELLED`、运行**经 `TERMINATION_REQUESTED → TERMINATING → TERMINATED`**（`SUBSCRIPTION_STOPPED`）、副作用 0；断言不存在 `AWAITING_REVIEW → TERMINATED` 直达记录（C-1）。
9. **恢复不新增 attempt**：approve 后重复恢复/跨资源恢复 → `market_dispatch_attempt` 行数不变、`attemptNo` 不变、`resumeCount` 递增；`RETRY` 才 `attemptNo+1`。

> 全部 **NOT RUN**；需测试 Connector/测试资源/可注入时钟；不得以生产资源充当验收。

---

## 10. 影响与回写清单

| 文件 | 需要的改动 | Owner |
|---|---|---|
| `automation-subscription-contract.md` | P-RG-01/02/06 | Architect（2026-11-13 已应用到本体，见 `patch-application-2-report.md`） |
| `scheduling-and-capacity.md` | P-RG-03/04/05 | Architect（2026-11-13 已应用到本体；本文件独占 §2/§3） |
| `usage-grant-contract.md` §7 | PEP 判定顺序第 8 步"高风险 → AWAITING_REVIEW"改为"高风险 → 闸门在副作用前阻断（P1）" | Architect |
| `immediate-termination.md` §3.2 | `AWAITING_REVIEW` 的终止边由 P3 定稿；**订阅停止只经 `TERMINATION_REQUESTED`**（C-1） | Architect（P3） |
| `ready-evidence-schema.md` | 无需改（Ready 与复核闸门无关） | — |
| PD（MKT/AUTO/RUN） | 运行详情需展示"挂起原因/闸门点/复核人/SLA/恢复结果"；不得把 `AWAITING_REVIEW` 画成"等待执行" | RUN/AUTO PD |
| T4-AUTO / T4-RUN Task Order | 新增 `ReviewGate`/`ReviewHold` 表与 API；AC 增加 §9 用例 | Manager |

---

## 11. 未决与 NOT RUN

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| N6-1 | 占槽方案 A/B/C | **A** | Human（**H-1=A 已定**，`adopted-decisions.md` §7） |
| N6-2 | `maxPendingReviews` / `reviewMaxHoldMs` / 池 `pendingReviewLimit` 默认值 | 100 / 24h / 2× | Human + Architect（实测后调） |
| N6-3 | 超限行为：拒绝 vs 排队 | 拒绝（`REVIEW_BACKLOG_FULL`） | Human |
| N6-4 | `reviewTiming` 字段是否加入 ToolRegistry 注册表 | 是（新增，属 ToolRegistry 变更，需 GW Owner） | GW + Architect |

- **NOT RUN**：未实现 ReviewGate/ReviewHold/恢复链路；未建表；未改任何契约本体以外内容；未跑任何用例；未 commit/push；未伪造 Human 确认（H-1=A 按 `adopted-decisions.md` §7 记录引用，签批表仍为空；N6-2/N6-3 默认值仍待 Human 确认）。

## 更正注：§6 第 255 行 PR-41 逐次审批 Action（2026-11-13）

> 只追加，不改上文；第 255 行原文保留。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。依据：D-18 补充 2（`../../../decisions/decision-log-2026-11-13.md` 第 245 行）、TC-D3-SEC-03（Manager 2026-11-13 17:19 裁定，属实施口径；见 `../../../../EAAGP-003/sec-03-reconcile-2026-11-13.md` §5）。

第 255 行原文：「逐次审批的 Action 与审计：`mkt.automation.review`（复用）」。更正如下：

- 逐次审批走 `ApprovalRequest.kind=action`，按以下顺序：
  1. `sec.approval.request`（R2）：PEP 在调用前发起。
  2. `sec.approval.decide`（R3）：审批人不能是发起主体。
  3. `sec.approval.consume`（R3）：调用前原子消费，payloadHash 绑定本次工具调用参数。
- 不复用 `mkt.automation.review`（它已用于 `market-automation-subscribe` 和 ReviewTask），也不新增审批 kind。
- 事件名 `REVIEW_PRE_APPROVAL_REQUESTED/DECIDED` 保留；第 256 行（TaskRun 保持 `RUNNING`，超时返回 `REVIEW_PRE_APPROVAL_TIMEOUT`）不变。
