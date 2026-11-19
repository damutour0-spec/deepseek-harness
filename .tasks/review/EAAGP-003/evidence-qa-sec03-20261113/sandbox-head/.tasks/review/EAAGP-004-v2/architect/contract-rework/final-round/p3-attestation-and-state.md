# P3 证明过期语义统一 + TaskRun 状态图修订（TERMINATED_UNCERTAIN / partial 为标记）

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent；安全语义会签：SEC
- 来源：`decisions/consolidated-summary.md` §4 N3、§3.7 D2、§6 P3；`decisions/adopted-decisions.md` C3/D2/N3；`b4-b7-b8/attestation-expiry-semantics.md`（B7）、`b4-b7-b8/trust-root-contract.md`（B8）
- 修订对象：`immediate-termination.md` §2 L31（定稿应用）、§3.2 状态图与状态字段、§4.2 安全点强制、§9 事件/错误码；`execution-pool-and-dsh-registration.md` §8 L229（定稿应用）
- 边界：**只写本文件**；不改 ADR（ADR-14 正文不动）；不改代码/Migration/注册表/PD；不 commit/push；不伪造 Human 确认。
- Hunk 所有权（重要）：
  - `immediate-termination.md` §2 表 → B7 的 `P-B7-01/02` 已给文本；**本文件 P-AX-01 只是"定稿应用"**，不新增语义。
  - `execution-pool` §8 表 → B7 的 `P-B7-04` 已给文本；**P-AX-02 定稿应用**。
  - `immediate-termination.md` §3.2 / §3 状态字段 / §4.2 / §9 → **本文件独占**（B7/B8 未占用）。
  - `immediate-termination.md` §11 OQ 表 → **P6 独占**（本文件不碰，避免双补丁）。

---

## 0. 一句话结论

1. **证明过期拆两类（N3 三分法）**：**安全失败**（吊销/验签失败/密钥退役/tenant 越权/手动 revoke）→ 按 M-07 **立即终止**；**时效性过期**（TTL 到期/离线/网络抖动/控制面不可达）→ **只阻断新任务**，运行中按 **Lease TTL fail-closed**，**不主动终止**；池关闭/暂停**只停派发**。`execution-pool` §8 L229 与 `immediate-termination` §2 L31 的冲突以本口径统一。
2. **TaskRun 状态图重写**：删除状态 `TERMINATED_PARTIAL`（**partial 是标记不是状态**，C3），补 `TERMINATED_UNCERTAIN`；补 `AWAITING_REVIEW` 的进入/退出边（P1）；`CANCELLED` 只属于**派发层**，不进终止链。
3. **人工终止（D2）**：一期**不提供安全点选择 UI**；实际级别 `= max(SP1, 工具声明的 terminationPolicy)`；超 grace 由系统自动升级 `SP3` 并标记 `TERMINATED_UNCERTAIN`；人工终止原因只允许 `MANUAL` / `SAFETY_POLICY`。

---

## 1. 证明过期：最终口径（定稿文本）

### 1.1 三类事件（互斥）

| 类别 | 判定 | 资源状态 | 运行中任务 | 依据 |
|---|---|---|---|---|
| **安全失败** `SECURITY_FAILURE` | 存在**可核验反证**：挑战签名验不过、证书被吊销（CRL/OCSP 命中）、手动 `revoke`/安全类 `suspend`、节点密钥过 grace 期退役、tenant 越权/资源冲突、证书链明确不可验 | `REVOKED`（不可逆）/`SUSPENDED`（安全事件） | **立即终止**（安全点，`revocationEpoch+1`） | M-07、ADR-14 决策 1 |
| **时效性过期** `TIMELINESS_EXPIRY` | **无任何反证**：attestation TTL 到期、心跳/复证网络不可达、客户端证书 `notAfter` 到期（非吊销）、控制面维护、时钟超差、无法判定 | 仍 `REGISTERED` + `attestationState=EXPIRED_TIMELINESS`（或 `SUSPENDED` 可恢复） | **不主动终止**；不发新 Lease/ToolGrant；已有 Lease 走到期 → `OFFLINE_HALTED` → 安全点终止 | B7 §2.2、`FLT-D1-D5-decision.md` §4 |
| **池不可派发** `POOL_NOT_DISPATCHABLE` | 池 `PAUSED/DRAINING/CLOSED` | 资源/池状态不变 | **不终止**（只停派发；排队项语义见 P11） | FLT-D1/D5、P11 |

**硬规则**（防语义回潮）：
1. 时效性过期**不 bump** `revocationEpoch`（epoch 只表示"授权被撤销"）；安全失败**必须** bump。
2. 时效性过期**可自动恢复**（复证 PASS）；安全失败**不可自动恢复**（`REVOKED` 不可逆）。
3. "不主动终止"≠"无限运行"：Lease TTL（默认 300s）到期未续租 → `OFFLINE_HALTED` → 安全点终止，`reason=ATTESTATION_EXPIRED_TIMELINESS`。
4. 复证失败**先分类再动作**（签名类=安全 / 网络类=时效），分类**只能由服务端**做；群体性失效走熔断（`SUSPECTED_SYSTEMIC`），熔断期间**继续阻断新任务、暂停自动终止**。
5. 该定性（时效性过期**不属于** M-07"停用"）**已定（H-2 = B，Human 2026-11-12；记录见 `decisions/adopted-decisions.md` §7）**；`attestation-expiry-semantics.md` §8 决策卡按 B 执行。本文件按 B 组织补丁；`design-review-decision-table.md` 签批栏仍为空，**不代签**。

### 1.2 精确补丁（定稿应用）

#### P-AX-01 `immediate-termination.md` §2 触发源表：拆分"资源过期"行

**位置**：§2 表（L24–L35）中 `资源 suspended/revoked/attestation 过期` 行（L31）。

**原文（锚点）**：

```text
| 资源 suspended/revoked/attestation 过期 | 资源管理/安全事件 | 该资源上的会话/任务 | 是 |
```

**替换为（最终文本，来自 B7 `P-B7-01`）**：

```text
| 资源 `suspended`/`revoked`（含证书吊销、密钥退役、签名验不过、tenant 越权） | 资源管理/安全事件 | 该资源上的会话/任务 | **是（安全失败 → 立即终止）** |
| attestation 时效性过期（TTL 到期/离线/网络抖动/控制面不可达） | 定时判定/心跳 | 该资源上的**新**会话/任务 | **否**（只阻断新任务；运行中按 Lease TTL 到期 fail-closed） |
| 资源级「停止接单（维护）」 | 运维 | 该资源 | 否（不终止；仅 `accept_new_tasks=false` + 池排除 + 市场隐藏） |
```

**并在表后插入语义段（最终文本，来自 B7 `P-B7-02`）**：

```text
**证明过期的分类（B7）**

- **安全失败**（签名验不过/证书吊销/手动 suspend/revoke/密钥退役/tenant 越权）→ 按 M-07 **立即终止**：`revocationEpoch+1`、Lease/ToolGrant 立即失效、运行中任务 `TERMINATION_REQUESTED` → 安全点 → `TERMINATED`/`TERMINATED_UNCERTAIN`（partial 为标记）。
- **时效性过期**（TTL 到期/离线/网络抖动/控制面不可达）→ **只阻断新任务**：不 bump epoch、不失效已有 Lease、不发新 Lease/ToolGrant；运行中任务保持，直到 Lease TTL 到期 → `OFFLINE_HALTED` → 安全点终止（`reason=ATTESTATION_EXPIRED_TIMELINESS`）。
- 复证失败必须先分类（签名类=安全 / 网络类=时效）；分类规则、熔断与阈值见 `architect/contract-rework/b4-b7-b8/attestation-expiry-semantics.md`。
- **本段不改变**「撤权/停用 → 立即终止」的 M-07 语义；只明确"证明过期"默认**不属于**撤权/停用（该定性**已定 H-2=B**，见该文件 §8；`adopted-decisions.md` §7）。池不可派发只停派发，不终止运行中。
```

> 与 B7 的差异：本文件把 B7 文本里的 `TERMINATED_PARTIAL`（若出现）统一改为 `TERMINATED + partial 标记`（见 §2.2 C3 口径）。

#### P-AX-02 `execution-pool-and-dsh-registration.md` §8 失败与恢复表

**位置**：§8 整表（L225–L235）。

**原文（整表，锚点）**：

```text
| 场景 | 表现 | 恢复 |
|---|---|---|
| 证书过期/吊销 | 403，不接新任务；运行中会话按 TTL fail-closed | 重新注册/续证 |
| 挑战重放 | 401 `SHR_CHALLENGE_EXPIRED` | 重新取 challenge |
| 心跳长时间中断 | `UNREACHABLE`，候选排除；Assignment 不再接单 | 心跳恢复 + 复证 |
| 资源 drift | 调度排除 + 告警；不新建任务 | 节点重新收敛 |
| 池无候选 | 排队 + `EVT_NO_CAPACITY` 告警 | 扩容/改标签（运维） |
| tenant 绑定冲突 | 409，人工介入 | 安全审计 |
| 资源密钥泄露 | 吊销 keyId/证书 → 全部门禁拒绝；现有 Lease 在 TTL 内失效 | 重新注册、密钥轮换 |
```

**替换为（最终文本，来自 B7 `P-B7-04`，`TERMINATED_PARTIAL` 已按 C3 改写）**：

```text
| 场景 | 表现 | 恢复 |
|---|---|---|
| **安全失败**：签名验不过 / 证书吊销（CRL 命中）/ 手动 revoke/suspend / 密钥退役 / tenant 越权 | 403 `SHR_ATTESTATION_INVALID`/`SHR_CERT_REVOKED`/`SHR_RESOURCE_REVOKED`（`retryable=false`）；池排除；**运行中立即终止**（安全点，`revocationEpoch+1`，`partial` 为标记） | `REVOKED` 不可逆：重新注册 + 新密钥/证书 + 人工解除；`SUSPENDED` 需安全事件结案 |
| **时效性过期**：attestation TTL 到期 / 离线 / 网络抖动 / 控制面不可达 | 403 `SHR_ATTESTATION_EXPIRED`（`retryable=true`）；列表 200 空；候选 `CAND_ATTESTATION_EXPIRED`；**不终止运行中**；不发新 Lease/ToolGrant；到 Lease TTL → `OFFLINE_HALTED` | 复证成功即自动恢复；控制面恢复后先复证再继续 |
| 客户端证书过期（非吊销） | `SUSPENDED` + 告警（运维）；不按安全事件 | 续证 + 复证 |
| 信任锚/CRL 同步过期（>24h） | 503 `SHR_TRUST_ANCHOR_STALE`（不可判定 → 阻断新任务） | 修复同步；见 `trust-root-contract.md` |
| 群体性安全失败（≥阈值） | `SUSPECTED_SYSTEMIC`：继续阻断新任务、**暂停自动终止**、告警 | SEC 人工确认 `CONFIRM_SECURITY`/`CONFIRM_CONTROL_PLANE` |
| 挑战重放 | 401/409 `SHR_CHALLENGE_EXPIRED`/`SHR_CHALLENGE_USED` | 重新取 challenge |
| 心跳长时间中断 | `UNREACHABLE`，候选排除；Assignment 不再接单 | 心跳恢复 + 复证 |
| 资源 drift | 调度排除 + 告警；不新建任务 | 节点重新收敛 |
| 池无候选 | 排队 + `EVT_NO_CAPACITY` 告警 | 扩容/改标签（运维） |
| tenant 绑定冲突 | 409，人工介入 | 安全审计 |
| 资源密钥泄露 | 吊销 keyId/证书 → 全部门禁拒绝；Lease/ToolGrant 级联失效 + epoch+1 | 重新注册、密钥轮换（双人复核） |
```

---

## 2. TaskRun 状态图修订（C3）

### 2.1 问题

`immediate-termination.md` §3.2（L56–L68）存在三处与 C3 冲突：

1. `TERMINATING --> TERMINATED_PARTIAL`：把 **partial 做成状态**（C3 明确"partial 是标记不是状态"）。
2. 缺 `TERMINATED_UNCERTAIN`（Session 图 §3.1 有，TaskRun 图没有；L113 的 SP3 又说"标记 `TERMINATED_UNCERTAIN`"，自相矛盾）。
3. 缺 `AWAITING_REVIEW` 的退出边：`AWAITING_REVIEW --> APPROVED` 之后没有回到执行/终止的边（复核通过后"转 RUNNING"在状态图里不可达）；驳回后 `REJECTED` 是**复核任务**状态，不是 `TaskRun` 状态。

### 2.2 最终状态图（替换 §3.2）

```mermaid
stateDiagram-v2
  [*] --> RUNNING: 节点领取、二次校验 Assignment 通过
  RUNNING --> AWAITING_REVIEW: PEP 在首个外部副作用/投递处阻断（挂起，P1）
  AWAITING_REVIEW --> RUNNING: 复核通过 → 重新门禁 + 按 payloadHash/effectKey 恢复
  AWAITING_REVIEW --> TERMINATED: 仅复核驳回/超时未生效（REVIEW_REJECTED / REVIEW_EXPIRED_NOT_EFFECTIVE；无外部副作用）
  AWAITING_REVIEW --> TERMINATION_REQUESTED: 订阅 STOPPED/EXPIRED/撤销、Grant/租户撤销、资源安全失败（外部终止唯一出口）
  RUNNING --> TERMINATION_REQUESTED: revoke/stop/cancel/lease-expired/resource-security-failure
  TERMINATION_REQUESTED --> TERMINATING: 安全点协商
  TERMINATING --> TERMINATED: 到达安全点 + 证据落库
  TERMINATING --> TERMINATED_UNCERTAIN: 超 grace / 证据截止未回传 / 强制终止
  RUNNING --> COMPLETED: 正常完成（+ 输出投递按 §8）
  RUNNING --> FAILED: 失败（重试耗尽/不可恢复错误）
  TERMINATED --> [*]
  TERMINATED_UNCERTAIN --> [*]
  COMPLETED --> [*]
  FAILED --> [*]
```

**说明（写进契约）**：

```text
- **状态只有 8 个**：`RUNNING / AWAITING_REVIEW / TERMINATION_REQUESTED / TERMINATING / TERMINATED / TERMINATED_UNCERTAIN / COMPLETED / FAILED`（**无** `TERMINATED_PARTIAL`）。
- **partial 是标记**：`termination.partial.isPartial=true`，记录 `completedSteps/totalSteps/outputRef`；不再有 `TERMINATED_PARTIAL` 状态。
- **UNCERTAIN 必带未知副作用证据**：至少一项 `sideEffects[].unknown=true` 或 `sideEffectUnknown=true`；否则不得置 UNCERTAIN。
- **CANCELLED 属派发层**：`market_trigger_dispatch.status=CANCELLED`（排队取消）不是 TaskRun 状态；排队取消**不进终止链**（C3/G3）。
- **AWAITING_REVIEW 的两个出口不得混用（C-1）**：
  - `AWAITING_REVIEW → TERMINATED` **只**用于复核结论本身：`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE`（被挂起动作未执行，无需安全点协商）。
  - `AWAITING_REVIEW → TERMINATION_REQUESTED` 用于一切外部终止事件：订阅 `STOPPED`/`EXPIRED`/撤销、Grant/租户撤销、资源安全失败；终态 `TERMINATED(reason=SUBSCRIPTION_STOPPED/GRANT_REVOKED/…)`。**禁止**为订阅停止增加 `AWAITING_REVIEW → TERMINATED` 直达边。
- **无 TaskRun `EXPIRED` 状态（C-2）**：闸门到期写 `ReviewGate.status=EXPIRED`；TaskRun 保持 `AWAITING_REVIEW`，再由 P1 §7 的终止边进入 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`。
```

#### P-AX-03 `immediate-termination.md` §3.2 整块替换

**位置**：§3.2（L54 标题 + L56–L68 mermaid）。

**原文（锚点，标题 + 整块 mermaid）**：

````text
### 3.2 TaskRun（RUN 域，需扩展）

```mermaid
stateDiagram-v2
  [*] --> RUNNING
  RUNNING --> TERMINATION_REQUESTED: revoke/stop/cancel/lease-expired
  TERMINATION_REQUESTED --> TERMINATING: safe-point negotiation
  TERMINATING --> TERMINATED: safe point reached
  TERMINATING --> TERMINATED_PARTIAL: grace 到期，部分副作用未完成/未知
  RUNNING --> AWAITING_REVIEW: 高风险（PEP 阻断）
  AWAITING_REVIEW --> APPROVED: 复核通过
  AWAITING_REVIEW --> REJECTED: 驳回（可转会话）
  TERMINATED --> [*]
  TERMINATED_PARTIAL --> [*]
```
````

**替换为**：§2.2 的 mermaid + "说明"块（逐字采用）。

### 2.3 状态字段（替换 §3 的 `termination` JSON）

**位置**：§3 `**状态字段（追加到 TaskRun/Session 投影）**` 代码块（L70–L92）。

**关键改动**：
- `status` 枚举：`TERMINATED | TERMINATED_UNCERTAIN`（删除 `TERMINATED_PARTIAL`）。
- `reason` 枚举：新增/限定为下方集合；**人工终止只允许 `MANUAL` / `SAFETY_POLICY`**（D2 + RUN 补充）。
- `safePoint` 语义：记录**实际执行级别** `max(SP1, 工具声明)`，不是用户选择。
- `partial`：明确是标记对象；`TERMINATED_UNCERTAIN` 必须 `sideEffects[].unknown=true` 至少一项。

#### P-AX-04 §3 状态字段替换

**原文（锚点，整块 JSON）**：

```json
{
  "termination": {
    "requestedAt": "2026-11-11T09:00:00Z",
    "requestedBy": "system:grant-revoke",
    "reason": "GRANT_REVOKED",
    "reasonRef": "agr.001",
    "deadlineAt": "2026-11-11T09:00:30Z",
    "safePoint": "AFTER_CURRENT_TOOL",
    "safePointReachedAt": "2026-11-11T09:00:12Z",
    "terminatedAt": "2026-11-11T09:00:13Z",
    "status": "TERMINATED | TERMINATED_PARTIAL | TERMINATED_UNCERTAIN",
    "partial": { "isPartial": true, "completedSteps": 3, "totalSteps": 5, "outputRef": "artifact.partial.001", "outputHash": "sha256:..." },
    "sideEffects": [
      { "toolId": "tool.mes.write_workorder", "occurred": true, "unknown": false, "compensation": "REQUIRES_MANUAL", "compensationStatus": "PENDING" }
    ],
    "evidenceRef": "sha256:...",
    "revocationEpoch": 43
  }
}
```

**替换为**：

```json
{
  "termination": {
    "requestedAt": "2026-11-12T09:00:00Z",
    "requestedBy": "system:grant-revoke",
    "reason": "MANUAL | SAFETY_POLICY | GRANT_REVOKED | GRANT_EXPIRED | SUBSCRIPTION_STOPPED | TENANT_DISABLED | RESOURCE_SECURITY_FAILURE | ATTESTATION_SECURITY_FAILURE | ATTESTATION_EXPIRED_TIMELINESS | LEASE_EXPIRED | TIMEOUT | QUOTA_EXCEEDED | REVIEW_REJECTED | REVIEW_EXPIRED_NOT_EFFECTIVE | OUTPUT_DELIVERY_DENIED",
    "reasonRef": "agr.001",
    "deadlineAt": "2026-11-12T09:00:30Z",
    "requestedSafePoint": "SP1_AFTER_CURRENT_TOOL",
    "effectiveSafePoint": "SP1_AFTER_CURRENT_TOOL | SP2_ABORT_TOOL | SP3_FORCE_KILL",
    "safePointBasis": "MAX_OF_PLATFORM_DEFAULT_AND_TOOL_DECLARATION",
    "escalatedToSp3": false,
    "safePointReachedAt": "2026-11-12T09:00:12Z",
    "terminatedAt": "2026-11-12T09:00:13Z",
    "status": "TERMINATED | TERMINATED_UNCERTAIN",
    "partial": {
      "isPartial": true,
      "completedSteps": 3,
      "totalSteps": 5,
      "uncompletedSteps": ["step-4", "step-5"],
      "outputRef": "artifact.partial.001",
      "outputHash": "sha256:..."
    },
    "sideEffects": [
      { "toolId": "tool.mes.write_workorder", "effectKey": "sha256:...", "occurred": true, "unknown": false, "compensation": "REQUIRES_MANUAL", "compensationStatus": "PENDING" }
    ],
    "evidenceRef": "sha256:...",
    "evidenceDeadlineAt": "2026-11-12T09:00:30Z",
    "revocationEpoch": 43
  }
}
```

> `reason` 中 `MANUAL`/`SAFETY_POLICY` 仅由人工终止产生；系统原因**不得**由人选择（D2 + RUN 补充）。`ATTESTATION_EXPIRED_TIMELINESS` 只在 Lease 到期终止时出现（见 §1）。

---

## 3. 安全点与 grace（D2）

### 3.1 最终口径

| 规则 | 文本 |
|---|---|
| 默认下限 | 平台默认 **SP1**（`AFTER_CURRENT_TOOL`）；这是**下限**，不是固定值 |
| 实际级别 | `effectiveSafePoint = max(SP1, toolRegistry.terminationPolicy)`；运行时**不得**选择低于工具声明的级别（L115 既有硬规则） |
| 人工终止 UI | 一期**不提供**安全点选择；UI 只读显示"本次终止将在当前工具完成后生效（或按声明升级）" |
| 超 grace | `terminationGraceMs`（默认 10s）到期未达安全点 → 系统自动升级 `SP3_FORCE_KILL`，`escalatedToSp3=true`，状态 `TERMINATED_UNCERTAIN` |
| 证据截止 | 终止证据 `evidenceDeadlineAt`（默认 30s）未回传 → 服务端判定 `TERMINATED_UNCERTAIN` + 告警（不透支为 TERMINATED） |
| 原因白名单 | 人工终止 `reason ∈ {MANUAL, SAFETY_POLICY}`；系统原因由系统写入，人工接口拒绝其它值（400 `TERMINATION_REASON_NOT_ALLOWED`） |

> `terminationGraceMs=10s` 与证据截止 `=30s` 的取值**已定（H-4：OQ-50=10s / OQ-51=30s，Human 2026-11-12；`adopted-decisions.md` §7）**。原终止契约 §11 的 `OQ-43` 与权威 OQ-43「装载超时」撞号，故本文件引用新开的 **OQ-50 / OQ-51**（见 P6）；**编号登记与 Decision Log 回写仍待 Manager（M-2）**，但取值不再是"建议值"。

### 3.2 精确补丁

#### P-AX-05 `immediate-termination.md` §4.2 分级表后追加

**位置**：§4.2 表（L108–L113）之后的 bullet 列表（L115–L118）。

**原文（锚点）**：

```text
- 工具在 ToolRegistry 声明 `terminationPolicy`（SP0/SP1/SP2/SP3 上限）；运行时不得选择低于声明的强制级别。
- **高风险工具（shell/外部写/凭证）默认 SP1 或 SP2**，且 `offlinePolicy=FORBIDDEN`；不允许"等模型跑完再停"。
- 终止宽限 `terminationGraceMs` 默认 10s（可配）；超时 → `TERMINATED_PARTIAL`/`TERMINATED_UNCERTAIN`。
- 安全点判定必须在 DSH 本地执行（控制面不可达时也要生效），由本地 PEP/运行时 hook 实现。
```

**替换为**：

```text
- 工具在 ToolRegistry 声明 `terminationPolicy`（SP0/SP1/SP2/SP3 上限）；运行时**不得**选择低于声明的强制级别。
- **一期人工终止不提供安全点选择**（D2）：`effectiveSafePoint = max(SP1_AFTER_CURRENT_TOOL, toolRegistry.terminationPolicy)`，UI 只读显示；人工终止 `reason` 只允许 `MANUAL`/`SAFETY_POLICY`。
- **高风险工具（shell/外部写/凭证）默认 SP1 或 SP2**，且 `offlinePolicy=FORBIDDEN`；不允许"等模型跑完再停"。
- 终止宽限 `terminationGraceMs` 默认 **10s**（可配，**OQ-50=10s 已定 H-4**）；超 grace 未达安全点 → **系统自动升级 SP3**（`escalatedToSp3=true`）→ `TERMINATED_UNCERTAIN`（**不是** `TERMINATED_PARTIAL`；partial 另作标记）。
- 终止证据截止 `terminationEvidenceDeadlineMs` 默认 **30s**（可配，OQ-51）；到期未回传 → 服务端置 `TERMINATED_UNCERTAIN` + 告警。
- 安全点判定必须在 DSH 本地执行（控制面不可达时也要生效），由本地 PEP/运行时 hook 实现。
```

#### P-AX-06 §9 事件与错误码追加

**位置**：§9 `**事件**`（L211）与 `**错误码**`（L213）。

- 事件：保留既有 9 个，追加 `TERMINATION_ESCALATED_TO_SP3`、`TERMINATION_EVIDENCE_DEADLINE_EXCEEDED`、`REVIEW_GATE_*`（由 P1 定义）。
- 错误码追加：

```text
| `TERMINATION_REASON_NOT_ALLOWED` | 400 | 人工终止原因不在 {MANUAL, SAFETY_POLICY} |
| `TERMINATION_GRACE_EXCEEDED` | 409/200 | 已超 grace 并升级 SP3；返回 UNCERTAIN 事实（幂等） |
| `TERMINATION_EVIDENCE_DEADLINE_EXCEEDED` | 409 | 证据截止已过；服务端判定 UNCERTAIN |
```

---

## 4. 与其它决策的收敛检查

| 决策 | 本文件落点 | 一致性 |
|---|---|---|
| C3（完整状态链、partial 标记、UNCERTAIN、派发层 CANCELLED） | §2 状态图 + §2.2 说明 + P-AX-03/04 | ✅ |
| D1（SP1 为下限，工具声明更强以声明为准，OQ-30=A） | §3.1 `effectiveSafePoint=max(...)` | ✅ |
| D2（不提供选择、max、超 grace 升级 SP3 + UNCERTAIN、原因白名单） | §3.1、P-AX-05 | ✅ |
| D3（订阅 STOPPED → 终止·未生效） | §2.2 `AWAITING_REVIEW → TERMINATION_REQUESTED`（经终止链）→ `TERMINATED(SUBSCRIPTION_STOPPED)`；直达边**不**用于订阅停止 | ✅ |
| N3（三分法，池关闭只停派发） | §1、P-AX-01/02 | ✅ |
| B7（安全/时效分类、熔断、阈值配置化） | §1 引用其文本；阈值不重复定义 | ✅ |
| B8（信任根/吊销判定） | 只引用 `trust-root-contract.md`（S 修正版） | ✅ |
| OQ-30（Human A：当前工具完成后停止新调用） | `max(SP1, …)` 与 OQ-30=A 一致 | ✅ |

---

## 5. 验收（E2 级；测试节点/测试 CA 必须标明）

1. **状态枚举**：实现中不存在 `TERMINATED_PARTIAL`；`partial` 只出现在 `termination.partial`。
2. **UNCERTAIN 证据**：SP3 升级或证据截止 → `TERMINATED_UNCERTAIN` + `unknown=true` 至少一项；无证据时为 `TERMINATED`。
3. **安全失败**：伪造签名 → 终止链 + `revocationEpoch+1` + Lease/ToolGrant 失效（≤推送延迟）。
4. **时效性过期**：TTL 到期 → 新任务 403 `retryable=true`；运行中仍 RUNNING；Lease TTL 到 → `OFFLINE_HALTED` → 终止（`ATTESTATION_EXPIRED_TIMELINESS`）；**不 bump epoch**。
5. **人工终止**：`reason=GRANT_REVOKED` 经人工接口 → 400；`SP1` 工具声明 SP2 时实际 SP2；超 grace → SP3 + UNCERTAIN。
6. **复核边**：`AWAITING_REVIEW` 通过后可回到 `RUNNING`；驳回 → `TERMINATED`（`REVIEW_REJECTED`）；订阅停止 → `TERMINATION_REQUESTED → TERMINATING → TERMINATED`（`SUBSCRIPTION_STOPPED`）且复核任务 `CANCELLED`；直达 `AWAITING_REVIEW → TERMINATED` 仅用于 `REVIEW_REJECTED`/`REVIEW_EXPIRED_NOT_EFFECTIVE`。
7. **排队取消**：`CANCELLED` 只出现在派发记录；无对应 TaskRun 终止记录。

> 全部 **NOT RUN**；需测试 CA/测试节点/可注入时钟；不得以生产资源充当验收。

---

## 6. 未决与 NOT RUN

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| N3-1 | 时效性过期是否算 M-07「停用」（B7 §8，选项 A/B/C） | **B（不算）** | **Human（H-2=B 已定，`adopted-decisions.md` §7）** |
| H-B | 熔断"暂停自动终止"是否接受 + SEC 值班 SLA ≤15min | 接受 | Human + SEC |
| N3-2 | `terminationGraceMs` / `terminationEvidenceDeadlineMs` 默认值 | 10s / 30s（OQ-50/OQ-51） | **Human（H-4 已定 10s/30s；编号登记待 Manager M-2）** |
| N3-3 | `attestation.ttlSeconds` 默认 12h（示例值） | 12h + 可配 + 实测后调 | Human + SEC |

- **NOT RUN**：`immediate-termination.md`/`execution-pool` 本体已按 P-AX-01/02 与 §2.2 定稿文本应用（2026-11-13，文本级，见 `../patch-application-2-report.md`）；未实现状态机/终止/分类/熔断；未改 ADR-14（正文保持 accepted 不变，仅加编号勘误注）；未跑 E1/E2/E3；未 commit/push；未伪造 Human 确认。
