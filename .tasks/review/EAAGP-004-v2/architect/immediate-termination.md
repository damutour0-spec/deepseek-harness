# 立即终止契约（安全点、partial、补偿、离线 fail-closed）

- 文档状态：`proposed`（EAAGP-004-v2 阶段三技术契约草案；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：Decision Log `M-07`（CONFIRMED）、`DD-25`、`DD-28`、OQ-30（待决）；BRB-R6（已修订）；[product-mode-integration.md](../product-mode-integration.md) §7 PR-32；[session-resource-delivery.md](../session-resource-delivery.md) §9
- 上游事实：`governance/src/fleet-v1.ts` L455–466（TaskRun 无终止状态，仅有 `CANCEL_REQUESTED→CANCELLED`）、`governance/src/tasks.ts`（Task 状态机）、`node-agent/node-agent.mjs` L516–564（`executeTask` 无终止处理）、`governance/src/lease-v1.ts`（lease revoke 最小实现）
- 效力：`proposed`；"立即终止"的业务目标已由 M-07 确认，但**安全点定义、外部副作用补偿、离线策略仍需 Human/SEC 决策（OQ-30）**。
- 补丁应用：2026-11-13 已应用 `final-round/` 的 P-AX-01～06（含 B7 定稿文本；H-2=B、H-4=10s/30s 已定）（文本级；仍为 `proposed`，见 `final-round/patch-application-2-report.md`）。

## 1. 目标与原则

**目标**：撤权/停用/到期/人工终止时，运行中的 Session/Event 任务在**有限时间内**停止新的工具调用与外部副作用，并按安全点结束，保留可审计的 partial 事实。

**原则**

1. **先阻断、后收尾**：先让 Lease/ToolGrant 失效并推送 epoch，使新工具调用立即被拒；再按安全点结束当前调用。
2. **不重写已完成事实**：已完成的 TaskRun/工具结果/审计不改写；partial 是**新增标注**，不是篡改。
3. **不可逆副作用不自动回滚**：外部业务写（MES 工单、消息发送）不能通过"技术回滚"消除；只能按补偿策略处理或转人工（ARCHITECT §7.3）。
4. **离线 fail-closed**：无法验证授权/撤销时，短 TTL 到期即停；高风险工具禁用离线。
5. **可审计**：终止请求、到达安全点、partial、补偿状态全部留证。

## 2. 触发源

| 触发 | 来源 | 目标对象 | 是否立即终止 |
|---|---|---|---|
| Grant 撤销（人工） | P15 / API | 该 Grant 下所有 Session | 是 |
| 组织岗位停用/离岗 | SEC/企业身份同步 | 命中岗位的 Grant | 是 |
| 订阅停用（STOPPED）/到期 | P16 / 定时 | 该订阅下运行中 Event 任务 | 是 |
| Listing 下架 | P04 | **不自动终止**已签发授权；可人工撤销 | 否（显式操作才终止） |
| 租户停用 | SEC | 该租户全部会话/任务 | 是 |
| 资源 `suspended`/`revoked`（含证书吊销、密钥退役、签名验不过、tenant 越权） | 资源管理/安全事件 | 该资源上的会话/任务 | **是（安全失败 → 立即终止）** |
| attestation 时效性过期（TTL 到期/离线/网络抖动/控制面不可达） | 定时判定/心跳 | 该资源上的**新**会话/任务 | **否**（只阻断新任务；运行中按 Lease TTL 到期 fail-closed） |
| 资源级「停止接单（维护）」 | 运维 | 该资源 | 否（不终止；仅 `accept_new_tasks=false` + 池排除 + 市场隐藏） |
| 人工终止（TaskRun/Session） | P18/D03 | 单个运行 | 是 |
| Lease 过期未续租 | 本地/服务端 | 单会话 | 是（fail-closed） |
| 超时/配额超限 | 调度/运行 | 单 TaskRun | 是（按 timeout 语义） |
| 安全策略（PDP 判定撤销） | SEC | 按策略 | 是 |

**证明过期的分类（B7）**

- **安全失败**（签名验不过/证书吊销/手动 suspend/revoke/密钥退役/tenant 越权）→ 按 M-07 **立即终止**：`revocationEpoch+1`、Lease/ToolGrant 立即失效、运行中任务 `TERMINATION_REQUESTED` → 安全点 → `TERMINATED`/`TERMINATED_UNCERTAIN`（partial 为标记）。
- **时效性过期**（TTL 到期/离线/网络抖动/控制面不可达）→ **只阻断新任务**：不 bump epoch、不失效已有 Lease、不发新 Lease/ToolGrant；运行中任务保持，直到 Lease TTL 到期 → `OFFLINE_HALTED` → 安全点终止（`reason=ATTESTATION_EXPIRED_TIMELINESS`）。
- 复证失败必须先分类（签名类=安全 / 网络类=时效）；分类规则、熔断与阈值见 `architect/contract-rework/b4-b7-b8/attestation-expiry-semantics.md`。
- **本段不改变**「撤权/停用 → 立即终止」的 M-07 语义；只明确"证明过期"默认**不属于**撤权/停用（该定性**已定 H-2=B**，见该文件 §8；`adopted-decisions.md` §7）。池不可派发只停派发，不终止运行中。

## 3. 终止状态机

### 3.1 Session

```mermaid
stateDiagram-v2
  [*] --> ACTIVE
  ACTIVE --> TERMINATION_REQUESTED: revoke/stop/expire/resource-invalid
  TERMINATION_REQUESTED --> TERMINATING: 收到终止指令，停止新工具调用
  TERMINATING --> TERMINATED: 到达安全点 + 证据落库
  TERMINATING --> TERMINATED_UNCERTAIN: 超出 grace 仍无法确认
  ACTIVE --> OFFLINE_HALTED: Lease 过期无法续租
  OFFLINE_HALTED --> TERMINATED: 恢复后补记
  TERMINATED --> [*]
  TERMINATED_UNCERTAIN --> [*]
```

### 3.2 TaskRun（RUN 域，需扩展）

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

**状态说明（P3 §2.2 定稿文本）**

- **状态只有 8 个**：`RUNNING / AWAITING_REVIEW / TERMINATION_REQUESTED / TERMINATING / TERMINATED / TERMINATED_UNCERTAIN / COMPLETED / FAILED`（**无** `TERMINATED_PARTIAL`）。
- **partial 是标记**：`termination.partial.isPartial=true`，记录 `completedSteps/totalSteps/outputRef`；不再有 `TERMINATED_PARTIAL` 状态。
- **UNCERTAIN 必带未知副作用证据**：至少一项 `sideEffects[].unknown=true` 或 `sideEffectUnknown=true`；否则不得置 UNCERTAIN。
- **CANCELLED 属派发层**：`market_trigger_dispatch.status=CANCELLED`（排队取消）不是 TaskRun 状态；排队取消**不进终止链**（C3/G3）。
- **AWAITING_REVIEW 的两个出口不得混用（C-1）**：
  - `AWAITING_REVIEW → TERMINATED` **只**用于复核结论本身：`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE`（被挂起动作未执行，无需安全点协商）。
  - `AWAITING_REVIEW → TERMINATION_REQUESTED` 用于一切外部终止事件：订阅 `STOPPED`/`EXPIRED`/撤销、Grant/租户撤销、资源安全失败；终态 `TERMINATED(reason=SUBSCRIPTION_STOPPED/GRANT_REVOKED/…)`。**禁止**为订阅停止增加 `AWAITING_REVIEW → TERMINATED` 直达边。
- **无 TaskRun `EXPIRED` 状态（C-2）**：闸门到期写 `ReviewGate.status=EXPIRED`；TaskRun 保持 `AWAITING_REVIEW`，再由 P1 §7 的终止边进入 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`。

> **应用记录**：本节已按 `final-round/p3-attestation-and-state.md` §2.2 的 P-AX-03/04 应用到本文件（2026-11-13）。

**状态字段（追加到 TaskRun/Session 投影）**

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

## 4. 安全点（Safe Point）定义

### 4.1 定义

**安全点** = 一个不存在"已发出但结果未知的工具调用"的执行边界，位于：

```text
模型轮次结束（无待执行工具调用） 或 单个工具调用返回之后、下一个工具调用/模型轮次开始之前
```

在该点终止，不会产生新的外部副作用，且已发生的调用结果可完整记录。

### 4.2 分级（按工具风险与可中断性）

| 级别 | 含义 | 适用 | 终止延迟上限（建议） |
|---|---|---|---|
| `SP0_IMMEDIATE` | 无可中断调用（只读/无副作用），立即停 | 只读工具、纯推理 | ≤1s |
| `SP1_AFTER_CURRENT_TOOL` | 等当前工具调用完成，不再发起下一个 | 默认（LOW/MEDIUM 风险） | ≤ 单工具 timeout（默认 30s） |
| `SP2_ABORT_TOOL` | 通过 executor 取消当前调用（协作式取消），记录 sideEffect 未知/已发生 | 长耗时/可取消工具 | ≤ 5s + executor 响应 |
| `SP3_FORCE_KILL` | 强制终止执行器/进程；标记 `TERMINATED_UNCERTAIN`，进入人工补偿 | 失控/高副作用/超 grace | ≤ 终止宽限（默认 10s） |

- 工具在 ToolRegistry 声明 `terminationPolicy`（SP0/SP1/SP2/SP3 上限）；运行时**不得**选择低于声明的强制级别。
- **一期人工终止不提供安全点选择**（D2）：`effectiveSafePoint = max(SP1_AFTER_CURRENT_TOOL, toolRegistry.terminationPolicy)`，UI 只读显示；人工终止 `reason` 只允许 `MANUAL`/`SAFETY_POLICY`。
- **高风险工具（shell/外部写/凭证）默认 SP1 或 SP2**，且 `offlinePolicy=FORBIDDEN`；不允许"等模型跑完再停"。
- 终止宽限 `terminationGraceMs` 默认 **10s**（可配，**OQ-50=10s 已定 H-4**）；超 grace 未达安全点 → **系统自动升级 SP3**（`escalatedToSp3=true`）→ `TERMINATED_UNCERTAIN`（**不是** `TERMINATED_PARTIAL`；partial 另作标记）。
- 终止证据截止 `terminationEvidenceDeadlineMs` 默认 **30s**（可配，OQ-51）；到期未回传 → 服务端置 `TERMINATED_UNCERTAIN` + 告警。
- 安全点判定必须在 DSH 本地执行（控制面不可达时也要生效），由本地 PEP/运行时 hook 实现。

### 4.3 工具调用中断语义

| 情况 | 处理 |
|---|---|
| 调用未开始 | 直接拒绝（Lease/ToolGrant 失效），不产生副作用 |
| 调用已发出、结果未返回 | 按 executor 能力：SP2 取消 → 标记 `sideEffectUnknown=true`；否则等待至 timeout（SP1） |
| 调用返回 | 记录结果 + 证据，不再发起下一个调用 |
| 结果已写外部系统但会话被终止 | 不改写外部事实；按 ToolRegistry `compensation` 处理；审计记录 |
| 模型流式输出中 | 停止接受新工具请求；已生成内容标记 partial，不当作完整结果 |

### 4.4 DSH 机制映射（H-12，2026-11-13；依赖四项实测）

本节把 SP1/SP2/SP3 映射到 DSH 的可执行机制；**不改 §4.2 的 SP 分级、D1/D2 结论与 ADR-0012 正文**。实测环境、命令、原始日志见 [`decisions/four-experiments-2026-11-13.md`](../decisions/four-experiments-2026-11-13.md) 与 [`decisions/evidence-2026-11-13/`](../decisions/evidence-2026-11-13)。

| 语义 | DSH 机制 | 实测结论 | 实现约束 |
|---|---|---|---|
| **SP1** 拒绝新调用、在途跑完 | 在 permission PEP 的 `ctx.tools.guard` 中读取**本任务停止标志**；标志存在时返回拒绝原因（`STOP_REQUESTED`），不派发新工具 | T-4：标志后放行调用 **0**；在途 step1 完成、step2/3 未执行；停止延迟 **5.4–7.6s**（含在途工具完成 + 下一轮模型决策） | 停止标志必须**每任务独立**（不能是全局）；guard 必须在工具预执行同步检查；标志只拒绝新调用，不取消在途调用 |
| **SP2** 中止当前任务 | 对本任务独立 DSH 进程发送 JSON-RPC `shutdown` | T-2：在途 60s 工具时回执 **15–194ms**、进程 **98–233ms** 退出、**exitCode 0**；工具未完成、无 partial | `shutdown` 是**进程级立即中断**，不是“等当前轮跑完”；上层必须记录在途工具未完成（判 `TERMINATED_UNCERTAIN` 或按安全点证据判定），**不得假设工具已完成** |
| **SP3** 强杀整棵进程树 | Windows：`taskkill /PID <taskPid> /T /F`；建议同时启用 Job Object（`KILL_ON_JOB_CLOSE`）兜底 | T-3：Stop-Process launcher / Stop-Process runtime / `taskkill /T /F` 三种方式均无孤儿进程、监听端口释放 | 不得只杀外层 `cmd.exe`；必须按本任务 DSH 进程 PID 杀整树；detached/breakaway 子进程需 Job Object 兜底（未测） |
| **超 grace 10s** | 发出 SP2 后启动 grace 计时；到点进程仍未退出 → 自动升级 SP3 | 实测 shutdown 正常在 <1s 退出，未触发升级 | 升级时记 `escalatedToSp3=true`、`status=TERMINATED_UNCERTAIN`；不得记 `TERMINATED` |
| **证据截止 30s** | 终止证据回传截止；到期未回传 → 服务端 `TERMINATED_UNCERTAIN` + 告警 | 未在本轮实测范围内 | 不把“进程已退出”等同“证据完整”；证据缺失按 UNCERTAIN 处理 |

**进程模型前提（H-12）**：

1. 每个 TaskRun 一个独立 DSH 进程（`dsh --profile sdk`），取消只作用于本任务进程；不得依赖 DSH rc3 不存在的“单会话 cancel”。
2. 一期不提供暂停：`/pause` 返回 409，UI 无暂停；「稍后继续」= 停止后重跑。
3. `shutdown` 无 partial 回执，节点侧必须把“在途工具未完成”上报给治理面，由 RUN 状态机按安全点/`TERMINATED_UNCERTAIN` 判定。

**ACP 备选切换条件**（H-12，不在一期默认采用）：

- 前置实测表明单进程启动耗时或内存不可接受（T-1 建议阈值：热 P95 > 3.5s 或 RSS > 350MB/任务）；
- 或节点并发需求使“每任务一进程”模型不成立（容量/内存上限）。
- 切换只改执行适配器；**不改 `cancelTask` 契约，也不改治理层状态机**。本轮 T-1～T-4 均通过，**不触发 ACP**。

**依赖标注**：SP1 停止标志、SP2 shutdown 行为、SP3 进程树均在 2026-11-13 实测通过；但“生产化 guard 集成到 permission PEP / 节点任务隔离 / Job Object”仍是实现项，不因本节文字视为已完成。

## 5. partial 标记与输出

1. **标记**：TaskRun/Session 的 `termination.partial.isPartial=true`，并记录 `completedSteps/totalSteps`、已完成产物引用与 hash。
2. **产物**：partial 产物单独存引用（`artifact.partial.*`），不与完整结果混淆；UI 明确展示"部分完成/已终止"。
3. **下游**：Event 输出契约（`requireCompleted/requireReviewed`）默认拒绝 partial；partial 只能作为异常通知/复核输入。
4. **不可改写**：已 `COMPLETED` 的 TaskRun 不因后续撤销改为 FAILED；如撤销发生在完成后，仅记录 `revokedAfterCompletion` 事实。
5. **证据**：partial 证据包含终止原因、安全点、未完成步骤、副作用清单、补偿状态、签名。

## 6. 外部副作用补偿

### 6.1 分类（ToolRegistry `compensation.mode`）

| 模式 | 含义 | 终止后动作 |
|---|---|---|
| `NONE` | 只读/无副作用 | 无需补偿 |
| `IDEMPOTENT_RETRY` | 幂等写，可安全重试或确认 | 记录，不自动重放；由业务幂等键兜底 |
| `COMPENSATABLE` | 有明确补偿操作（如撤销草稿/删除临时记录） | 生成补偿任务（**需审批/人工确认后执行**，不自动改业务事实） |
| `REQUIRES_MANUAL` | 无安全补偿（消息已发、工单已建） | 转人工处置队列，记录 `compensationStatus=PENDING/IN_PROGRESS/DONE/FAILED` |

### 6.2 补偿流程（建议）

```text
终止 → 汇总副作用清单（toolId, argsHash, resultHash, occurred/unknown）
 → 按 compensation.mode 分类
 → COMPENSATABLE：创建 compensation_task（审批后执行，幂等，审计）
 → REQUIRES_MANUAL：进入人工补偿队列（SLA/责任人），不自动执行
 → 全部记录 compensationStatus；未完成不阻塞终止（终止已生效）
```

- **禁止自动回滚业务写入**：EAAGP 不直接写业务系统；补偿只能是显式的、经审批的受控动作。
- **未知副作用**（`sideEffectUnknown=true`）优先级最高：必须人工确认，且审计标记。
- 补偿失败不重试到无限：按策略上限 + 死信 + 告警。

## 7. 离线 fail-closed

| 机制 | 规则 |
|---|---|
| Lease TTL | 默认 300s；到期未续租 → 停止新工具调用（`OFFLINE_HALTED`） |
| 时钟容差 | ≤60s；超差拒绝续租/上报 |
| revocationEpoch | 单调递增；DSH 本地缓存 epoch，收到更高值立即失效所有 ToolGrant/Lease；无法确认时按 TTL 兜底 |
| 高风险工具 | `offlinePolicy=FORBIDDEN`：控制面不可达即拒绝，不允许离线执行 |
| 只读/低风险 | `TTL_ONLY`：可在 TTL 内继续，证据本地缓存待补传 |
| 证据补传 | 本地持久化 outbox；恢复后补传；补传失败不重放副作用，只告警 |
| 会话恢复 | 控制面恢复后，DSH 必须先续租/复证成功才可继续；否则终止并补记 |
| 防绕过 | 不允许通过重启进程/改本地时钟延长离线窗口；启动时校验时间与 epoch（可用签名时间戳兜底） |

- **不可达判定**：连续 N 次心跳/续租失败（建议 3 次，覆盖 ≥3×心跳间隔）即进入离线模式，不等 Lease 到期才降级（高风险工具立即拒绝）。
- 离线窗口内不允许新会话、新 Event 任务、新工具授权。

## 8. 撤销与终止的传播

```mermaid
sequenceDiagram
  participant C as Console/SEC
  participant MKT as MKT
  participant RUN as RUN域
  participant R as DSH Resource(Local PEP)
  C->>MKT: revoke Grant / stop Subscription
  MKT->>MKT: 状态 CAS → REVOKED/STOPPED；revocationEpoch+1
  MKT->>RUN: 标记关联 Session/TaskRun TERMINATION_REQUESTED
  MKT-->>R: 推送终止事件（SSE/long-poll）+ Lease REVOKED
  R->>R: 本地 PEP 立即拒绝新工具调用（epoch）
  R->>MKT: 到达安全点/终止证据（签名）
  MKT->>RUN: TERMINATED / TERMINATED_UNCERTAIN（partial 为标记）
  MKT->>MKT: 审计 + 补偿任务（如需）
```

- **推送通道**：优先 SSE/长轮询（`GET /market/dsh/events`），断线由 heartbeat 续租响应携带 `revocationEpoch` 兜底；不依赖 NATS 到达（NATS 作为治理面内部事件）。
- **最大生效窗口**：控制面可达时 ≤ 推送延迟（建议 ≤5s）；不可达时 ≤ Lease TTL（默认 300s）+ 时钟容差；高风险工具 ≤ 离线判定（建议 ≤45s）。
- **幂等**：重复终止请求返回同一终止记录；不重复补偿。

## 9. API 与事件

| # | 方法/路径 | 用途 | Action（提案） |
|---|---|---|---|
| T-01 | `POST /api/v1/market/sessions/{id}/terminate` | 终止会话 | `mkt.session.terminate` |
| T-02 | `POST /api/v1/market/automation-runs/{taskId}/terminate` | 终止 Event 运行 | `mkt.automation.terminate` |
| T-03 | `GET /api/v1/market/dsh/events?after=` | 终止/撤销推送（SSE/long-poll） | 资源门禁 |
| T-04 | `POST /api/v1/market/sessions/{id}/termination-evidence` | 上报安全点/partial 证据 | `mkt.session.ready`（资源身份） |
| T-05 | `GET /api/v1/market/compensations` / `POST .../{id}/decide` | 补偿队列/决策 | 读 `run.compensation.read`；处置 `sec.compensation.approve`（P5 C-1/H-3） |

**事件**：`TERMINATION_REQUESTED`、`SAFE_POINT_REACHED`、`TERMINATED`、`TERMINATED_UNCERTAIN`、`COMPENSATION_REQUIRED`、`COMPENSATION_COMPLETED`、`COMPENSATION_FAILED`、`OFFLINE_HALTED`、`TERMINATION_ESCALATED_TO_SP3`、`TERMINATION_EVIDENCE_DEADLINE_EXCEEDED`、`REVIEW_GATE_*`（由 P1 定义）。（"终止·部分完成"不设独立事件：partial 为标记；C3/P3）

**错误码**：`TERMINATION_ALREADY_REQUESTED`（幂等 200）、`TERMINATION_NOT_FOUND`、`TERMINATION_CONFLICT`（状态不允许）、`TERMINATION_EVIDENCE_INVALID`、`COMPENSATION_NOT_ALLOWED`。

| 新增错误码（P-AX-06） | HTTP | 含义 |
|---|---|---|
| `TERMINATION_REASON_NOT_ALLOWED` | 400 | 人工终止原因不在 {MANUAL, SAFETY_POLICY} |
| `TERMINATION_GRACE_EXCEEDED` | 409/200 | 已超 grace 并升级 SP3；返回 UNCERTAIN 事实（幂等） |
| `TERMINATION_EVIDENCE_DEADLINE_EXCEEDED` | 409 | 证据截止已过；服务端判定 UNCERTAIN |

## 10. 失败矩阵

| 场景 | 处理 | 证据 |
|---|---|---|
| 推送失败（离线） | 等 Lease TTL 兜底；进入 OFFLINE_HALTED | 心跳/续租失败记录 |
| 当前工具不可取消 | 等 timeout 或 SP3；标记 sideEffectUnknown | 工具证据 |
| 终止证据未回传 | 服务端按 deadline 置 TERMINATED_UNCERTAIN；告警 | 状态/审计 |
| 补偿任务失败 | 重试上限 + 死信 + 人工 | 补偿记录 |
| 撤销与完成并发 | 已完成事实保留；记录撤销后事实，不改写 | 审计 |
| 重复撤销/终止 | 幂等返回 | 审计 |
| 多资源同一 Grant | 广播终止到所有相关资源；各自回证 | 资源级证据 |
| 终止期间新工具请求 | 本地 PEP 拒绝（`TERMINATION_REQUESTED`/epoch） | PEP 证据 |

## 11. 开放决策

| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| OQ-30 | 安全点定义、工具中断、补偿、partial（BLOCKER） | 上述 SP0–SP3 + 显式 partial + 补偿分类；高风险默认 SP1/SP2 | Human + SEC |
| OQ-37 | 本地工具/执行器是否可协作取消 | 建议受控执行器必须支持 SIGTERM/取消协议；否则按 SP3 处理 | Human + SEC |
| OQ-38 | 高风险离线策略 | 高风险 `FORBIDDEN`；低风险 `TTL_ONLY` | Human + SEC |
| OQ-43 | 终止宽限与超时 | grace 默认 10s；终止证据 deadline 30s | Human |
| DD-31 | partial 是否允许后续补装/续跑 | 不建议"续跑同会话"；可新会话重做（显式） | Human（PENDING） |

## 12. 追溯

| 决策/需求 | 落点 |
|---|---|
| M-07 立即终止/安全点/partial/不改写 | 全文 |
| PR-32 撤权停用立即终止 | §2、§8 |
| DD-25 fail-closed | §7 |
| DD-28 证据 | §5、§9 |
| BRB-R6（修订） | §1 原则 2、§5 |
| REQ-MKT-009 | §5、§8 |

## 13. NOT RUN / 待验证

- `NOT RUN`：未实现终止/补偿/离线逻辑；未在真实 DSH 上验证工具取消与安全点；未做并发/故障注入测试。
- 待验证：DSH SDK 是否提供工具调用取消/中断 hook；`run_code`/shell 执行器能否 SIGTERM 取消；node-agent 事件通道能否承载终止推送；现有 `CANCEL_REQUESTED` 语义能否扩展而非新建状态。

> **编号注（2026-11-14 追加，TC-MGR-04 收口；不改写上文）**：§11 L308 的「OQ-37 本地工具/执行器是否可协作取消」**不读作 OQ-45**（OQ-45 是 Session 执行位置）。它属于 Architect 口径原号 OQ-37「本地工具允许范围与执行器形态」（`open-questions.md` L172、L202）的子主题，按原号 OQ-37 读；p6 P-OQ-07 提议的子项写法 `OQ-37.cancel` 仍为 proposed，未采纳。同表 L309、L310 的撞号不在本注范围（见 `architect/contract-rework/final-round/p6-new-oq-and-renumber.md` C2/C3），待核。依据（路径相对 `.tasks/review/EAAGP-004-v2/`）：`decisions/decision-log-2026-11-13.md` L428–L444；QA 盘点 `qa/mgr04-residual-inventory-2026-11-14.md` §2.4、§3.4 #55。

## 过时表述注（2026-11-14，TC-P1-CLOSE-ARC-01 第三轮）

> 只追加，不改写上文任何原行。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8）。下文「Manager 2026-11-14 00:22 处理意见」是 Manager 转述，不是 li 已确认。路径相对本文件所在目录 `.tasks/review/EAAGP-004-v2/architect/`。

1. **:236**（原文「| Lease TTL | 默认 300s；到期未续租 → 停止新工具调用（`OFFLINE_HALTED`） |」）：其中「进入 `OFFLINE_HALTED`」的部分已被 `../decisions/decision-log-2026-11-13.md:281`「一期不新增 OFFLINE_HALTED」取代。一期节点离线且 Lease 到期时，按 OQ-52 方案 3（`../decisions/decision-log-2026-11-13.md:412-421`「OQ-52 收口」，提交 `b7d5de4`；:421 Q4「TERMINATED_UNCERTAIN 一期写入（方案 3）」）由控制面走终止链，原因 `LEASE_EXPIRED`（方案 3 的原因码见 `../../EAAGP-003/arc-draft-oq-offline-lease-expiry-2026-11-13.md:48`，已有枚举见仓库根 `governance/src/task-run-state.ts:63`），终态 `TERMINATED_UNCERTAIN`。触发范围（是否只限离线且 Lease 到期、离线如何判定）待 li 确认。:236 中「默认 300s」「到期未续租 → 停止新工具调用」不受本注影响。原行不改。
2. **:267**（原文「- **最大生效窗口**：控制面可达时 ≤ 推送延迟（建议 ≤5s）；不可达时 ≤ Lease TTL（默认 300s）+ 时钟容差；高风险工具 ≤ 离线判定（建议 ≤45s）。」）：其中「高风险工具 ≤ 离线判定（建议 ≤45s）」与 Manager 2026-11-14 00:22 处理意见中「一期按 `node.last_seen` 超过 300s 判离线」如何并存，取决于 li 对 `TERMINATED_UNCERTAIN` 触发条件的裁定。待 li 定，见验收清单 C-04：`../acceptance-pack-001-003-2026-11-14.md:74`（C-04「断线／离线」条）、`:76`（C-04「超期状态与证据截止」条）。本注不写结论。原行不改。

## 过时表述注（续，2026-11-14，TC-P1-CLOSE-ARC-01 第四轮）

> 只追加，不改写上文任何原行。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8）。口径与本文件 :335（第三轮 :236 注）一致。路径相对本文件所在目录 `.tasks/review/EAAGP-004-v2/architect/`。

1. **:43**（§2「证明过期的分类（B7）」，原文「- **时效性过期**（TTL 到期/离线/网络抖动/控制面不可达）→ **只阻断新任务**：不 bump epoch、不失效已有 Lease、不发新 Lease/ToolGrant；运行中任务保持，直到 Lease TTL 到期 → `OFFLINE_HALTED` → 安全点终止（`reason=ATTESTATION_EXPIRED_TIMELINESS`）。」）：受影响的只是其中「离线」情形下「直到 Lease TTL 到期 → `OFFLINE_HALTED` → 安全点终止」这一段：OFFLINE_HALTED 相关部分已被 `../decisions/decision-log-2026-11-13.md:281`「一期不新增 OFFLINE_HALTED」取代；一期节点离线且 Lease 到期时，按 OQ-52 方案 3（`../decisions/decision-log-2026-11-13.md:412-421`，提交 `b7d5de4`；:421 Q4「TERMINATED_UNCERTAIN 一期写入（方案 3）」）由控制面走终止链，原因 `LEASE_EXPIRED`，终态 `TERMINATED_UNCERTAIN`，触发范围待 li 确认。本条其余内容（时效性过期不属撤权、只阻断新任务、不 bump epoch、不失效已有 Lease、不发新 Lease/ToolGrant、运行中任务在 Lease 到期前保持）不受影响。离线且 Lease 到期时，原因码用 `LEASE_EXPIRED` 还是原文的 `ATTESTATION_EXPIRED_TIMELINESS`，以及 TTL 到期、网络抖动、控制面不可达等非离线情形是否也走同一收口，本注不定，待 li 定。原行不改。
2. **:58**（§3.1 Session 状态机，原文「  ACTIVE --> OFFLINE_HALTED: Lease 过期无法续租」）：受影响的是 `OFFLINE_HALTED` 这一状态和这条边：OFFLINE_HALTED 相关部分已被 `../decisions/decision-log-2026-11-13.md:281`「一期不新增 OFFLINE_HALTED」取代；一期节点离线且 Lease 到期时，按 OQ-52 方案 3（`../decisions/decision-log-2026-11-13.md:412-421`，提交 `b7d5de4`；:421 Q4「TERMINATED_UNCERTAIN 一期写入（方案 3）」）由控制面走终止链，原因 `LEASE_EXPIRED`，终态 `TERMINATED_UNCERTAIN`，触发范围待 li 确认。OQ-52 定的是 TaskRun 终止链；Session 状态机里「Lease 过期」这条边改画成什么，本注不定，待 li 定。同图其余边（:53-57、:60-61）不受影响。原行不改。
3. **:59**（§3.1 Session 状态机，原文「  OFFLINE_HALTED --> TERMINATED: 恢复后补记」）：受影响的是整条边，包括「恢复后补记」为 `TERMINATED`：OFFLINE_HALTED 相关部分已被 `../decisions/decision-log-2026-11-13.md:281`「一期不新增 OFFLINE_HALTED」取代；一期节点离线且 Lease 到期时，按 OQ-52 方案 3（`../decisions/decision-log-2026-11-13.md:412-421`，提交 `b7d5de4`；:421 Q4「TERMINATED_UNCERTAIN 一期写入（方案 3）」）由控制面走终止链，原因 `LEASE_EXPIRED`，终态 `TERMINATED_UNCERTAIN`，触发范围待 li 确认，不是节点恢复后补记为 `TERMINATED`。原行不改。
4. **:294**（§10 失败矩阵，原文「| 推送失败（离线） | 等 Lease TTL 兜底；进入 OFFLINE_HALTED | 心跳/续租失败记录 |」）：受影响的只是「进入 OFFLINE_HALTED」：OFFLINE_HALTED 相关部分已被 `../decisions/decision-log-2026-11-13.md:281`「一期不新增 OFFLINE_HALTED」取代；一期节点离线且 Lease 到期时，按 OQ-52 方案 3（`../decisions/decision-log-2026-11-13.md:412-421`，提交 `b7d5de4`；:421 Q4「TERMINATED_UNCERTAIN 一期写入（方案 3）」）由控制面走终止链，原因 `LEASE_EXPIRED`，终态 `TERMINATED_UNCERTAIN`，触发范围待 li 确认。同行「等 Lease TTL 兜底」和证据列「心跳/续租失败记录」不受影响。原行不改。

补充（同时覆盖本节和 :335 第三轮 :236 注）：`LEASE_EXPIRED` 作为原因码为 Manager 裁定（TC-P1-CLOSE-RUN-01 Q3），属于已有枚举 `governance/src/task-run-state.ts:63` 的实现细节；decision-log :421 本身未写该原因码。此为 Manager 裁定，不是 li 确认。

## 更正注（2026-11-14，TC-P1-CLOSE-ARC-02）：00:22 意见中的离线判定

> 只追加，不改写上文任何原行。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8）。

1. **被更正的行**：
   - :333（第三轮注说明行）「下文「Manager 2026-11-14 00:22 处理意见」是 Manager 转述，不是 li 已确认」：说明本身不变，补充下述定性。
   - :336（第三轮 :267 注）「与 Manager 2026-11-14 00:22 处理意见中「一期按 `node.last_seen` 超过 300s 判离线」如何并存」：此处「300s 判离线」应读作 Manager 给 li 的建议，不是裁定；与 :267「高风险工具 ≤ 离线判定（建议 ≤45s）」如何并存，仍待 li 定。
2. **定性**：按 Manager 2026-11-14 01:47 更正（TC-P1-CLOSE-ARC-02，Manager 转述，不是 li 确认）：「Manager 2026-11-14 00:22 处理意见」中的「一期按 `node.last_seen` 超过 300s 判离线」只是 Manager 给 li 的**建议**，不是裁定；离线判定待 li 定。口径以 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md:445-473`「Manager 裁定补登 2026-11-14 01:30」B6（`:467`「候选判定与离线阈值待 li 定……目前是可替换的保守默认实现；由于一期不签发任务级 Lease，实际基本不会收口」）为准。现有实现 `governance/src/task-run-offline-sweep.ts:62-84`（未跟踪，只读核实）的默认判定是：只认绑定该 TaskRun 的 `policy_lease`；最晚 Lease 已到期（`:82` `l.lease_expires_at < $3`）；`GREATEST(n.last_seen, ri.last_heartbeat)` 早于最晚 Lease 到期时间（`:84`），即「Lease 到期后再无心跳」，代码中没有 300s 常量；`:63` 自标「保守口径，【待 li 拍板第 1–2 项】」。这是保守默认实现，不是最终口径。
3. **已查、无需更正**：:338-347（第四轮注）没有引用 00:22 意见或 `last_seen` 300s，只写「触发范围待 li 确认」，与 B6 一致；:347 的 `LEASE_EXPIRED` 出处句与 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md:462`（B1，Manager 裁定）一致。
4. 另：决策日志中检索不到 00:22 意见的书面记录（`.tasks/review/EAAGP-003/qa-review-report.md:133`；`.tasks/review/EAAGP-001/qa-review-report.md:77` 条件 (b)），凡引用 00:22 意见的地方，仍只是 Manager 转述，待 Manager 补登或 li 确认。

## 编号注（2026-11-16，TC-MGR-07）：§11 L309／L310 撞号

> 只追加，不改写上文任何原行。追加人：Manager 文档清理 Agent。路径相对 `.tasks/review/EAAGP-004-v2/`。依据：`decisions/decision-log-2026-11-13.md` L428–L444（裁定 1）、L443、L494–L501（TC-MGR-07 范围）；`qa/mgr04-residual-inventory-2026-11-14.md` §2.4、§3.4 #55、§6 U5；`architect/contract-rework/final-round/p6-new-oq-and-renumber.md` §1 C2/C3、§2。

- **L309**（`| OQ-38 | 高风险离线策略 | 高风险 FORBIDDEN；低风险 TTL_ONLY | Human + SEC |`）：内容与 Human 2026-11-11 批准的「OQ-38 离线与立即终止（A. 高风险禁止离线；低风险租约到期 fail-closed）」是同一决定（`open-questions.md` L149，§5.4）；按 Manager 裁定 1，该旧号已更名 **OQ-46**（`open-questions.md` §5.5 L162、§7.1）。它与权威 OQ-38「本地工具参数约束／证据粒度／离线」（`open-questions.md` L173、L203）撞号。**本行按 OQ-46（旧号 OQ-38）读，不读作权威 OQ-38，也不读作 OQ-45。**
- **L310**（`| OQ-43 | 终止宽限与超时 | grace 默认 10s；终止证据 deadline 30s | Human |`）：与权威 OQ-43「装载超时／重试／PARTIAL」（`open-questions.md` L178、L208，§5.3 L136 已 RESOLVED）撞号；该主题目前**没有有效编号**。p6 §2 提议新开 **OQ-50**（终止宽限 `terminationGraceMs`）与 **OQ-51**（终止证据截止 `terminationEvidenceDeadlineMs`），状态 `proposed`，由 Human 决定。**本卡不改号，待 li 定；在此之前本行只按「终止宽限／证据截止（未编号）」理解，不得读作权威 OQ-43。**
- L309、L310 原行不改；`architect/scheduling-and-capacity.md:289` 的 OQ-37 子主题注仍待该文件入库或确认后补（`open-questions.md` §7.4 第 4 条）。
