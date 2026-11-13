# C-1～C-5 硬冲突修复（third-round）

- 文档状态：`proposed`（**未经 Human/Manager 审批；补丁全部"未应用"，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 输入：
  1. [remaining-blockers.md §4](../second-round/remaining-blockers.md)（C-1～C-5）
  2. [second-round-check.md §1/§3](../second-round/second-round-check.md)（逐项证据）
  3. [adopted-decisions.md §7](../../../decisions/adopted-decisions.md)（H-1～H-11，2026-11-12 全部同意）
  4. [final-round/](../final-round/)（P1/P2/P3/P5、S、README 补丁矩阵）
- 边界：**只写本目录**；不改生产代码/Migration/SEC 注册表/PD 文件/`docs/adr`/架构基线；不 commit/push；**不伪造 Human/SEC/Manager 确认**。
- 效力：本文只给**定稿语义 + 精确补丁文本**。所有 `P-C*-*` 补丁均**未应用**；引用它们的文档不得声称"已修复"。

---

## 0. 结论总表

| # | 缺陷 | 本轮定稿 | 补丁 | 决策依据 |
|---|---|---|---|---|
| **C-1** | STOPPED 边双出口（P1 §2.4/§7、P3 §2.2） | **唯一出口 = `AWAITING_REVIEW → TERMINATION_REQUESTED`**；直达 `→ TERMINATED` 只保留"复核结论本身"（驳回/超时未生效） | P-C1-01～09 | D3（已采纳）；Architect 契约定稿（不新增 Human 决策） |
| **C-2** | `→EXPIRED` 指向 TaskRun（P1 §7） | **`ReviewGate.status=EXPIRED`**；TaskRun 保持 `AWAITING_REVIEW`，随后经 §7 进入 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`；**TaskRun 无 `EXPIRED` 状态** | P-C2-01～07 | P3 §2.2 八态；Architect 定稿 |
| **C-3** | 复核恢复是否新增 `attemptNo`（P1 §4 vs P2 §3.4） | **恢复不新增 attempt**：同 `attemptNo`/`attemptKey`/`dispatchKey`，`resumeCount+1`；只有 `RETRY`/`REPLAY` 递增 `attemptNo` | P-C3-01～10 | P2 §3.4、G3；Architect 定稿 |
| **C-4** | S-A 90d 双信任窗口 | 按 **H-8 ①**：旧锚 `ROTATING` 窗口 **≤7d**（与 S-F overlap 7d 一致）；补 `trustEpoch`、快照水位、两条独立失效路径 | P-C4-01～13 | **H-8 ①** |
| **C-5** | P5↔PD Action 集合 | 出**全模块 Action 盘点**：canonical **74** 条（种子 36 + 新增 38），另有 1 条条件；P5 "只加 owner / 新增 3～4 条"的影响判断**不成立**，改为 36 条补 owner + 38 条新增 + 13 组改名/收敛（§5.4 共 16 行：另 3 组为废弃/并存/不登记） | P-C5-01～11 | **H-3**（方案 A） |

> **前置状态（不代签）**：H-1～H-11 已按 `adopted-decisions.md §7` 记录为 Human 同意；但 `design-review-decision-table.md` 的签批栏仍为空，**不宣称"已签批/已冻结"**。本文按 H-1=A、H-2=B、H-3=方案 A、H-4=10s/30s、H-8=① 组织补丁。

**补丁应用顺序（防双补丁）**：

- **P1**：P-C1-01 → P-C2-03（§2.4 追加注）→ P-C1-02 → P-C1-03 → P-C1-04 → P-C2-01 → P-C2-02 → P-C2-07 → P-C2-04 → P-C2-05 → P-C3-01 → P-C3-02 → P-C3-03 → P-C3-04 → P-C3-05。
- **P3**：P-C1-05（mermaid 整块）→ P-C1-06（说明替换）→ P-C2-06（追加）→ P-C1-07 → P-C1-08。
- **P2**：P-C3-06 → P-C3-07 → P-C3-08 → P-C3-09 → P-C3-10。
- **S**：P-C4-01 → … → P-C4-13（同文件顺序）。
- **P5 / sec-read-models / P9**：P-C5-01 → P-C5-02 → P-C5-02b → P-C5-02c → P-C5-03 → P-C5-04 → P-C5-05 → P-C5-06 → P-C5-07 → P-C5-08 → P-C5-09 → P-C5-10 → P-C5-11。

> 同一块只应用一个补丁：P-C1-05 与 P-C1-06 同属 P3 §2.2（前者图、后者说明），不重叠；P-C2-06 追加在 P-C1-06 之后；P-C5-02b/02c 与 P-C5-05 不重叠（对象权威表 / §3.1 优点 / §4.5 清单）。

---

## 1. C-1：STOPPED 边双出口

### 1.1 缺陷与证据

| 位置 | 原文 | 问题 |
|---|---|---|
| P1 §2.4 L113 | `AWAITING_REVIEW → TERMINATED`：驳回/超时未生效/**订阅停止** | 把订阅停止写成直达终态 |
| P1 §7 L230 | 订阅 `STOPPED`/`EXPIRED`/撤销 → **进入终止链** | 与 §2.4 的直达边冲突 |
| P3 §2.2 L130 | `AWAITING_REVIEW --> TERMINATED`（注释含"订阅停止"） | 同上 |
| P3 §2.2 L131 | `AWAITING_REVIEW --> TERMINATION_REQUESTED`（注释含"撤权/停用"） | 同一事件出现两个出口 |

**后果**：RUN 实现必须分叉；D3 "进终止链"与"直达终态"没有唯一答案，且直达边会绕过 `TERMINATION_REQUESTED/TERMINATING` 的安全点与证据链。

### 1.2 定稿语义（唯一出口规则）

1. **外部终止事件**（订阅 `STOPPED`/`EXPIRED`、撤销、Grant/租户撤销、资源安全失败）→ **只走**
   `AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED`，终态 `reason=SUBSCRIPTION_STOPPED / GRANT_REVOKED / …`。
2. **复核结论本身**（`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE`）→ 仍可走
   `AWAITING_REVIEW → TERMINATED`。理由：被挂起动作**从未执行**，无需安全点协商，也不存在"已发生副作用的终止"；这是"复核未生效"而不是"外部撤权"。
3. `AWAITING_REVIEW → TERMINATED` 的注释**不得**再出现"订阅停止/撤权/停用/资源安全失败"。
4. 订阅停止时：`ReviewTask → CANCELLED`、`ReviewGate → VOID/CANCELLED`、被挂起动作不执行；这些动作与"进终止链"可同时发生，不构成第二个 TaskRun 出口。

### 1.3 精确补丁

#### P-C1-01 P1 §2.4 状态表：拆成两行

**位置**：[p1-review-gate.md §2.4](../final-round/p1-review-gate.md) 表格第 3 行（L113）。

**原文（锚点）**：

```text
| TaskRun | `AWAITING_REVIEW → TERMINATED` | 驳回/超时未生效/订阅停止（**副作用未执行**，`partial.isPartial` 按实际步骤） |
```

**替换为**：

```text
| TaskRun | `AWAITING_REVIEW → TERMINATED` | **仅复核结论本身**：驳回/超时未生效（`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE`；副作用未执行，`partial.isPartial` 按实际步骤） |
| TaskRun | `AWAITING_REVIEW → TERMINATION_REQUESTED` | **仅外部终止事件**：订阅 `STOPPED`/`EXPIRED`/撤销、Grant/租户撤销、资源安全失败（终止链优先；终态 `reason=SUBSCRIPTION_STOPPED`/`GRANT_REVOKED`/…） |
```

并在表格后插入：

```text
> **C-1 单出口规则**：订阅停止/撤权/停用**不得**走 `AWAITING_REVIEW → TERMINATED` 直达边，必须经 `TERMINATION_REQUESTED` 进终止链（D3）。直达边只保留"复核结论本身"（驳回/超时未生效）：此时被挂起动作从未执行，无需安全点协商。
```

#### P-C1-02 P1 §7 交互表：订阅停止行改为终止链

**位置**：P1 §7 表格中"订阅 `STOPPED`/`EXPIRED`/撤销"行（L230）。

**原文（锚点）**：

```text
| 订阅 `STOPPED`/`EXPIRED`/撤销 | 进入终止链；终态"终止·未生效"（`reason=SUBSCRIPTION_STOPPED`）；被挂起动作**不执行**；ReviewTask → `CANCELLED`（不记复核人驳回）；结果只读保留 | D3、M-07、AS-INV-07/09 |
```

**替换为**：

```text
| 订阅 `STOPPED`/`EXPIRED`/撤销 | **唯一出口**：`AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED`（终态"终止·未生效"，`reason=SUBSCRIPTION_STOPPED`）；**不得**写 `AWAITING_REVIEW → TERMINATED` 直达边；被挂起动作**不执行**；ReviewTask → `CANCELLED`（不记复核人驳回）；结果只读保留 | D3、M-07、AS-INV-07/09、C-1 |
```

同时把"Grant/租户撤销"行改为：

**原文（锚点）**：

```text
| Grant/租户撤销 | 同 STOPPED（`reason=GRANT_REVOKED`） | M-07 |
```

**替换为**：

```text
| Grant/租户撤销 | 经 `AWAITING_REVIEW → TERMINATION_REQUESTED` 进终止链（`reason=GRANT_REVOKED`/`TENANT_DISABLED`） | M-07、C-1 |
```

#### P-C1-03 P1 §5.2 A-7：关闸后进终止链

**原文（锚点）**：

```text
| A-7 | 订阅 PAUSED 时复核照常（D3）；STOPPED/EXPIRED/撤销时关闸（§7） | — |
```

**替换为**：

```text
| A-7 | 订阅 PAUSED 时复核照常（D3）；STOPPED/EXPIRED/撤销时：ReviewTask→`CANCELLED`、gate→`VOID`，运行**经 `TERMINATION_REQUESTED` 进终止链**（§7，C-1）；**不得**直达 `TERMINATED` | — |
```

#### P-C1-04 P1 §9 验收 8：断言无直达边

**原文（锚点）**：

```text
8. **暂停 vs 停止**：`PAUSED` 复核照常可恢复；`STOPPED` 复核任务 `CANCELLED`、运行 `TERMINATED`（`SUBSCRIPTION_STOPPED`）、副作用 0。
```

**替换为**：

```text
8. **暂停 vs 停止**：`PAUSED` 复核照常可恢复；`STOPPED` 复核任务 `CANCELLED`、运行**经 `TERMINATION_REQUESTED → TERMINATING → TERMINATED`**（`SUBSCRIPTION_STOPPED`）、副作用 0；断言不存在 `AWAITING_REVIEW → TERMINATED` 直达记录（C-1）。
```

#### P-C1-05 P3 §2.2 状态图：整块替换

**位置**：[p3-attestation-and-state.md §2.2](../final-round/p3-attestation-and-state.md) mermaid（L125–142）。

**替换为**：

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

#### P-C1-06 P3 §2.2 "说明"块：替换 reason 区分 bullet

**原文（锚点）**：

```text
- **AWAITING_REVIEW → TERMINATED 的 reason 区分**：`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE` / `SUBSCRIPTION_STOPPED`；均为"终止·未生效"，副作用未发生。
```

**替换为**：

```text
- **AWAITING_REVIEW 的两个出口不得混用（C-1）**：
  - `AWAITING_REVIEW → TERMINATED` **只**用于复核结论本身：`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE`（被挂起动作未执行，无需安全点协商）。
  - `AWAITING_REVIEW → TERMINATION_REQUESTED` 用于一切外部终止事件：订阅 `STOPPED`/`EXPIRED`/撤销、Grant/租户撤销、资源安全失败；终态 `TERMINATED(reason=SUBSCRIPTION_STOPPED/GRANT_REVOKED/…)`。**禁止**为订阅停止增加 `AWAITING_REVIEW → TERMINATED` 直达边。
```

#### P-C1-07 P3 §4 收敛表 D3 行

**原文（锚点）**：

```text
| D3（订阅 STOPPED → 终止·未生效） | §2.2 `AWAITING_REVIEW → TERMINATED` + reason `SUBSCRIPTION_STOPPED` | ✅ |
```

**替换为**：

```text
| D3（订阅 STOPPED → 终止·未生效） | §2.2 `AWAITING_REVIEW → TERMINATION_REQUESTED`（经终止链）→ `TERMINATED(SUBSCRIPTION_STOPPED)`；直达边**不**用于订阅停止 | ✅ |
```

#### P-C1-08 P3 §5 验收 6

**原文（锚点）**：

```text
6. **复核边**：`AWAITING_REVIEW` 通过后可回到 `RUNNING`；驳回 → `TERMINATED`（`REVIEW_REJECTED`）；订阅停止 → `TERMINATED`（`SUBSCRIPTION_STOPPED`）且复核任务 `CANCELLED`。
```

**替换为**：

```text
6. **复核边**：`AWAITING_REVIEW` 通过后可回到 `RUNNING`；驳回 → `TERMINATED`（`REVIEW_REJECTED`）；订阅停止 → `TERMINATION_REQUESTED → TERMINATING → TERMINATED`（`SUBSCRIPTION_STOPPED`）且复核任务 `CANCELLED`；直达 `AWAITING_REVIEW → TERMINATED` 仅用于 `REVIEW_REJECTED`/`REVIEW_EXPIRED_NOT_EFFECTIVE`。
```

#### P-C1-09 P1 §10 影响行（可选一致性）

**原文（锚点）**：

```text
| `immediate-termination.md` §3.2 | `AWAITING_REVIEW` 的终止边由 P3 定稿 | Architect（P3） |
```

**替换为**：

```text
| `immediate-termination.md` §3.2 | `AWAITING_REVIEW` 的终止边由 P3 定稿；**订阅停止只经 `TERMINATION_REQUESTED`**（C-1） | Architect（P3） |
```

### 1.4 验收 / 回归检查

1. grep P1/P3 中 `AWAITING_REVIEW → TERMINATED` 的注释，**不得**含"订阅停止/撤权/停用/资源安全失败"。
2. 订阅 STOPPED 的测试用例：状态序列必须出现 `TERMINATION_REQUESTED` 与 `TERMINATING`；不得只出现 `TERMINATED`。
3. 复核驳回/超时用例：不得要求 `TERMINATION_REQUESTED`（无外部副作用）。
4. RUN 的终止记录 `reason` 与 `requestedBy` 必须能区分"复核结论"与"外部撤权"。

### 1.5 不覆盖

- 不改变 M-07 的"立即终止"语义；只是把"出口"统一到终止链。
- 不改变 P1 方案 A（H-1=A）的释放槽位/Lease 行为。

---

## 2. C-2：`→EXPIRED` 指向 TaskRun

### 2.1 缺陷与证据

P1 §7 L233：

```text
| 资源时效性过期 | **不终止**；恢复时门禁失败 → 保持 `AWAITING_REVIEW` 直到 `reviewMaxHold` → `EXPIRED` | P3 §2.2 |
```

P3 §2.2 的 TaskRun 只有 8 态，**无 `EXPIRED`**。按 P1 字面实现会新增第 9 个 TaskRun 状态，违反 P3 §2.2 与 §5.1。

### 2.2 定稿语义

1. `EXPIRED` 是 **`ReviewGate.status` / `ReviewTask.status`** 的值，**不是** `TaskRun.status`。
2. 资源时效性过期时：**不终止**；恢复门禁失败（时效类）→ `TaskRun` 保持 `AWAITING_REVIEW`。
3. 到 `reviewMaxHoldMs`：先写 **`ReviewGate.status=EXPIRED`**；`TaskRun` 在**该时点不变**（仍 `AWAITING_REVIEW`）。
4. 随后按 P1 §7"复核超时"行进入 `TERMINATED(reason=REVIEW_EXPIRED_NOT_EFFECTIVE)`；被挂起动作不执行。
5. 任何实现不得把 `EXPIRED` 写入 `TaskRun.status`；P3 验收 1（无 `TERMINATED_PARTIAL`）之外，再加"无 `EXPIRED` TaskRun 状态"。

### 2.3 精确补丁

#### P-C2-01 P1 §5.2 A-3

**原文（锚点）**：

```text
| A-3 | 挂起保留期限：`reviewMaxHoldMs`；到期未决 → `EXPIRED`（不生效） | 24h |
```

**替换为**：

```text
| A-3 | 挂起保留期限：`reviewMaxHoldMs`；到期未决 → **`ReviewGate.status=EXPIRED`**（闸门到期，不生效）；**TaskRun 不置 `EXPIRED`**（仍 `AWAITING_REVIEW`），随后按 §7 复核超时行进入 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)` | 24h |
```

#### P-C2-02 P1 §7 资源时效性过期行

**原文（锚点）**：

```text
| 资源时效性过期 | **不终止**；恢复时门禁失败 → 保持 `AWAITING_REVIEW` 直到 `reviewMaxHold` → `EXPIRED` | P3 §2.2 |
```

**替换为**：

```text
| 资源时效性过期 | **不终止**；恢复时门禁失败（时效类）→ 保持 `AWAITING_REVIEW`；到 `reviewMaxHold` → **`ReviewGate.status=EXPIRED`**（TaskRun 运行态不变，仍 `AWAITING_REVIEW`）→ 按本表"复核超时"行进入 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`；**TaskRun 无 `EXPIRED` 状态** | P3 §2.2、C-2 |
```

#### P-C2-03 P1 §2.4 表后加对象区分注

在 P1 §2.4 表格后（P-C1-01 的新注之后）追加：

```text
> **C-2 对象区分**：`EXPIRED` 是 `ReviewGate.status` / `ReviewTask.status` 的值，**不是** `TaskRun.status`。`TaskRun` 只有 P3 §2.2 的 8 个状态；闸门到期只改闸门/复核任务，随后由 P1 §7 的终止边落到 `TERMINATED(reason=REVIEW_EXPIRED_NOT_EFFECTIVE)`。
```

#### P-C2-04 P1 §2.3 ReviewGate 硬规则追加第 5 条

**原文（锚点，第 4 条之后）**：

```text
4. `checkpointRef` 是可恢复检查点（模型轮次边界 + 已完成工具结果摘要 + 会话上下文摘要）；`portable=false` 表示含本地不可迁移状态（`LOCAL` 执行模式、本地文件句柄等）。
```

**替换为**：

```text
4. `checkpointRef` 是可恢复检查点（模型轮次边界 + 已完成工具结果摘要 + 会话上下文摘要）；`portable=false` 表示含本地不可迁移状态（`LOCAL` 执行模式、本地文件句柄等）。
5. `status=EXPIRED` 表示闸门超过 `reviewMaxHoldMs` 未决；**不等于** TaskRun 终止；TaskRun 终止由 §7 的 `TERMINATED` 边完成（C-2）。
```

#### P-C2-05 P1 §9 验收 5

**原文（锚点）**：

```text
5. **超时不自动通过**：SLA/硬截止到点 → `EXPIRED`/`REVIEW_EXPIRED_NOT_EFFECTIVE`，无自动通过路径。
```

**替换为**：

```text
5. **超时不自动通过**：SLA/硬截止到点 → `ReviewGate.status=EXPIRED`，随后 `TaskRun=TERMINATED(reason=REVIEW_EXPIRED_NOT_EFFECTIVE)`；`TaskRun` 从不出现 `EXPIRED`；无自动通过路径。
```

#### P-C2-06 P3 §2.2 "说明"块追加

在 P-C1-06 的新 bullet 后追加：

```text
- **无 TaskRun `EXPIRED` 状态（C-2）**：闸门到期写 `ReviewGate.status=EXPIRED`；TaskRun 保持 `AWAITING_REVIEW`，再由 P1 §7 的终止边进入 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`。
```

#### P-C2-07 P1 §7 "复核超时"行：显式 gate EXPIRED

**原文（锚点）**：

```text
| 复核超时（ESCALATE） | 继续升级；硬截止 → `TaskRun → TERMINATED`（`reason=REVIEW_EXPIRED_NOT_EFFECTIVE`），**不自动通过** | OQ-33 |
```

**替换为**：

```text
| 复核超时（ESCALATE） | 继续升级；硬截止 → **`ReviewGate.status=EXPIRED`** → `TaskRun → TERMINATED`（`reason=REVIEW_EXPIRED_NOT_EFFECTIVE`），**不自动通过**；TaskRun 无 `EXPIRED` | OQ-33、C-2 |
```

### 2.4 验收

1. 状态枚举检查：`TaskRun.status` 的 8 态之外**无** `EXPIRED`；`ReviewGate.status` 含 `EXPIRED`。
2. 时效性过期 + 闸门到期用例：gate=EXPIRED、TaskRun=AWAITING_REVIEW（到期时点）→ 随后 TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)；外部副作用计数=0。
3. 失败路径：不得因 gate EXPIRED 直接置 TaskRun COMPLETED/FAILED。

---

## 3. C-3：复核恢复是否新增 attemptNo

### 3.1 缺陷与证据

| 位置 | 原文 | 冲突 |
|---|---|---|
| P1 §4 步骤 4 L151 | `重新派发（新 attemptNo，同 dispatchKey/lineage；不热切换 revision）` | 恢复产生新 attempt |
| P2 §3.4 L187 | `复核后恢复 | … | 同 attempt 内恢复 | …` | 恢复不新增 attempt |
| P2 §3.1 L121 | `attemptKey = digest({lineageId, dispatchKey, attemptNo, runKind})`；attempt 是"一次执行尝试" | 若恢复新增 attempt，会与 `RETRY`/`REPLAY` 语义混淆 |

**后果**：同一 `dispatchKey` 下出现"恢复 attempt"，违反 P2 "`attemptNo` 只由 RETRY/REPLAY 递增"；"复核恢复不算重试"的审计口径失效。

### 3.2 定稿语义

1. **恢复不新增 attempt**：复核通过后的恢复是同一 `attemptNo` 的一个 **resume 段**；`attemptNo`、`attemptKey`、`dispatchKey`、`lineageId` 全部不变。
2. `market_dispatch_attempt` **不新增行**；只更新同一行：`resume_count+1`、`status=RESUMING→…`、`task_id/run_id` 不变、Assignment/Lease 引用可更新。
3. 只有 `RETRY`/`REPLAY` 才 `attemptNo+1` 并新增 attempt 行（`runKind` 区分）。
4. 跨资源恢复（`portable=true`）仍然是同一 attempt 的 resume 段：只更新 Assignment，不新建 attempt。
5. 审计事件 `REVIEW_RESUMED` 携带 `{attemptNo, resumeCount, effectKey, leaseId}`，用于证明"恢复不是重试"。
6. **H-1=A 不改变 attempt 口径**：`ReviewHold`、释放/重占槽位、重签 Lease 都发生在同一 attempt 的 resume 段内；`market_dispatch_attempt` 不新增行，`attemptNo` 不变。

### 3.3 精确补丁

#### P-C3-01 P1 §2.3 ReviewGate JSON 增加 resumeCount

**原文（锚点）**：

```json
  "attemptNo": 1,
  "subscriptionRevision": 3,
```

**替换为**：

```json
  "attemptNo": 1,
  "resumeCount": 0,
  "subscriptionRevision": 3,
```

#### P-C3-02 P1 §4 步骤 4

**原文（锚点）**：

```text
 4. 重新派发（新 attemptNo，同 dispatchKey/lineage；**不热切换 revision**）
```

**替换为**：

```text
 4. **恢复派发（同一 `attemptNo` 内恢复；不新增 attempt、不新增 `market_dispatch_attempt` 行）**：同 `dispatchKey`/`lineageId`，`resumeCount+1`；**不热切换 revision**（使用创建时绑定的 `subscriptionRevision`）。只有 `RETRY`/`REPLAY` 才 `attemptNo+1`（C-3）。
```

#### P-C3-03 P1 §4 步骤 6

**原文（锚点）**：

```text
 6. 执行被挂起动作（携带 Idempotency-Key=effectKey）；成功后 gate RESUMED
```

**替换为**：

```text
 6. 执行被挂起动作（携带 Idempotency-Key=effectKey）；成功后 gate RESUMED；审计事件含 `{attemptNo, resumeCount, effectKey, leaseId}`（`resumeCount` 已在步骤 4 递增，attemptNo 不变，C-3）
```

#### P-C3-04 P1 §4 硬规则追加第 5 条

在 P1 §4 "硬规则"第 4 条后追加：

```text
5. **复核恢复不新增 attempt（C-3）**：恢复是同一 `attemptNo` 的 resume 段；`attemptNo` 只由 `RETRY`/`REPLAY` 递增，`attemptKey` 不变；用 `resumeCount` 区分恢复次数。跨资源恢复（`portable=true`）也只更新 Assignment，不新建 attempt。
```

#### P-C3-05 P1 §9 验收追加第 9 条

```text
9. **恢复不新增 attempt**：approve 后重复恢复/跨资源恢复 → `market_dispatch_attempt` 行数不变、`attemptNo` 不变、`resumeCount` 递增；`RETRY` 才 `attemptNo+1`。
```

#### P-C3-06 P2 §3.1 增加 attempt/resume 边界

在 P2 §3.1 三个键表后追加：

```text
- **attempt 与 resume 的边界（C-3）**：`attemptKey` 表示一次逻辑执行尝试（首次 `DISPATCH` / `RETRY` / `REPLAY`）；复核恢复是同一 attempt 的 **resume 段**，不新建 attempt、不改变 `attemptKey`，用 `market_dispatch_attempt.resume_count` 计数。
```

#### P-C3-07 P2 §3.2 attempt 表增加 resume_count / 状态

**原文（锚点 1）**：

```text
  attempt_no INT NOT NULL
  run_kind TEXT NOT NULL            -- DISPATCH|RETRY|REPLAY
```

**替换为**：

```text
  attempt_no INT NOT NULL
  run_kind TEXT NOT NULL            -- DISPATCH|RETRY|REPLAY
  resume_count INT NOT NULL DEFAULT 0   -- 复核恢复次数；不改变 attempt_no（C-3）
```

**原文（锚点 2）**：

```text
  status TEXT NOT NULL              -- DISPATCHING|DISPATCHED|RUNNING|AWAITING_REVIEW|COMPLETED|FAILED|TERMINATED
```

**替换为**：

```text
  status TEXT NOT NULL              -- DISPATCHING|DISPATCHED|RUNNING|AWAITING_REVIEW|RESUMING|COMPLETED|FAILED|TERMINATED|TERMINATED_UNCERTAIN
```

#### P-C3-08 P2 §3.3 派发事务追加第 7 步

在 P2 §3.3 步骤 6 后追加：

```text
 7. 复核恢复：**不 INSERT** `market_dispatch_attempt`；只 UPDATE 同一 attempt 的 `resume_count+1`、`status=RESUMING`、Assignment/Lease 引用；`attempt_no`/`attempt_key` 不变（C-3）。
```

#### P-C3-09 P2 §3.4 恢复行

**原文（锚点）**：

```text
| 复核后恢复 | —（不是新 attempt 语义外的独立键） | 同 attempt 内恢复 | **创建时绑定的修订**（不热切换） | 同 key |
```

**替换为**：

```text
| 复核后恢复 | （不新增 attempt；同一 attempt 的 resume 段） | **不变**（`attemptNo` 不变；`resumeCount+1`） | **创建时绑定的修订**（不热切换） | 同 key |
```

#### P-C3-10 P2 §6 验收追加第 9 条

```text
9. **恢复不新增 attempt**：复核通过/跨资源恢复后 `attemptNo` 不变、`market_dispatch_attempt` 行数不变、`resumeCount+1`；`RETRY` 才 `attemptNo+1`。
```

### 3.4 验收

1. 同一 `dispatchKey` 下：首次 `DISPATCH`（attemptNo=1）→ 复核 `AWAITING_REVIEW` → 恢复后 attemptNo 仍=1、resumeCount=1。
2. 恢复后再失败并 `RETRY`：attemptNo=2、新 attempt 行、`runKind=RETRY`。
3. 审计可回答"本次恢复不是重试"（事件字段齐全）。
4. 跨资源恢复不新增 attempt；`portable=false` 且原资源不可用 → `REVIEW_CHECKPOINT_LOST`（不是新 attempt）。

---

## 4. C-4：S-A 的 90d 双信任窗口

### 4.1 缺陷与证据（H-8 ① 已定）

S §1.1 L27 原文：

```text
旧锚置 `ROTATING` 且 `not_after ≤ 切换时点 + 90d`（已签发证书在 `notAfter` 前仍可验签，否则会瞬间全断），到期 `RETIRED`。
```

问题：验签侧出现最长 **90 天**双 CA 同时受信窗口，与 S-A "双 CA 同时受信使攻击面翻倍"的理由冲突，也与 S-F "新旧证书重叠 7d"不一致。

**H-8 ①**：旧锚窗口 **≤7d**（保留"单 source"理由）。

> 说明：本节及 P-C4-01/05 中出现的 `90d` **仅为原文锚点**，不是目标值；应用补丁后，S 中**不得**再出现 `not_after ≤ 切换时点 + 90d`（证书有效期 90d 仍保留，两者不是一回事）。

### 4.2 定稿语义

1. **可签发**：每租户/平台任一时刻**恰好一个**可签发 `ENROLLMENT_CA.source`。
2. **切换**：旧 source 立即停止签发；旧锚置 `ROTATING`，`verification_only=true`，`rotating_ends_at = min(anchor.not_after, switchedAt + 7d)`；窗口 **≤7d**。若 `min(...) ≤ switchedAt`（旧锚已过期），**直接 `RETIRED`**，不产生 ROTATING 窗口。
3. **窗口内**：旧锚签发的证书在**未被吊销**时仍可验签（避免瞬间全断）。
4. **窗口结束**：旧锚 → `RETIRED`；仍链到旧锚的证书 → 验签 `UNKNOWN`（**时效性不可判定**，fail-closed：拒绝新任务、**不终止运行中**；运行中按 Lease TTL 到期终止）。
5. **两条独立失效路径不得合并**：
   - ① **吊销**（CRL/OCSP 命中、锚 `REVOKED`、CA 密钥泄露）→ **安全失败**（M-07，`revocationEpoch+1`，立即终止）；
   - ② **旧锚窗口结束/证书自然过期**（非吊销）→ **时效性**（P3 §1.1，不 bump `revocationEpoch`，不终止运行中）。
6. **`trustEpoch`**（新增，独立于 `revocationEpoch`）：
   - `sec_ca_binding.trust_epoch` 每 `scope_key` 单调递增，初始 1，禁止回退/重置；
   - +1 时机：binding 切换提交、锚 `TRUSTED→ROTATING`、`ROTATING→RETIRED`、锚 `REVOKED`、CA 密钥泄露/紧急轮换；
   - **计划内轮换只 bump `trust_epoch`**（轮换不是授权撤销）；**CA 密钥泄露/锚 REVOKED 同时 bump `trust_epoch` 与 `revocationEpoch`**；
   - 验签证据记录 `trustEpoch`；本地快照带 `trustEpoch` + 吊销水位；收到更高 `trustEpoch` 广播后旧快照一律 `UNKNOWN`。
7. **运营前提（残余风险，不重新拍板）**：7d 内必须完成受影响节点的换发/复证；未完成的节点新任务被 `UNKNOWN` 阻断（不终止运行中）。SEC 需给出批量换发方案与监控。

### 4.3 精确补丁

#### P-C4-01 S §1.1 "解释"行

**原文（锚点）**：

```text
| 解释 | "生效 source" = **允许签发新证书的 source**。切换 source 后：旧 source 立即**停止签发**，旧锚置 `ROTATING` 且 `not_after ≤ 切换时点 + 90d`（已签发证书在 `notAfter` 前仍可验签，否则会瞬间全断），到期 `RETIRED`。**不允许两个 source 同时处于可签发状态** |
```

**替换为**：

```text
| 解释 | "生效 source" = **允许签发新证书的 source**。切换 source 后：旧 source **立即停止签发**；旧锚置 `ROTATING`（**仅验签，不可签发**），窗口 **≤ 7d**（`rotating_ends_at ≤ switchedAt + 7d`，与 S-F 的 overlap **7d** 一致），到期 `RETIRED`。**已签发证书只在 ROTATING 窗口内、且未被吊销时仍可验签**；窗口结束后仍链到旧锚的证书按 `UNKNOWN` fail-closed 处理（拒绝新任务，不终止运行中；见 §2.8）。**不允许两个 source 同时处于可签发状态**。 |
```

#### P-C4-02 S §1.1 "硬规则"行

**原文（锚点）**：

```text
| 硬规则 | **每租户同一时间只能有一个生效的 `ENROLLMENT_CA.source`**（同一租户双 CA 同时受信会使攻击面翻倍） |
```

**替换为**：

```text
| 硬规则 | **每租户同一时间只能有一个生效的 `ENROLLMENT_CA.source`**（同一租户双 CA 同时受信会使攻击面翻倍）；旧锚 `ROTATING` 窗口 **≤7d 为硬上限**，**不得**延长到证书 `90d` 有效期，**也不得**由 `sec.ca.manage` 自行延期；如确需超过 7d，必须由 **Human 重新决策**并更新本决策记录（H-8①） |
```

#### P-C4-03 S §2.1 S-A bullet

**原文（锚点）**：

```text
- **CA 模式（S-A）**：一期 **平台 CA**（`source=PLATFORM_CA`）；企业 CA 走 **import 模式**（`source=ENTERPRISE_CA_IMPORT`，二期），SEC 不代签、只导锚。**每租户同一时间只能有一个生效 `ENROLLMENT_CA.source`**。
```

**替换为**：

```text
- **CA 模式（S-A）**：一期 **平台 CA**（`source=PLATFORM_CA`）；企业 CA 走 **import 模式**（`source=ENTERPRISE_CA_IMPORT`，二期），SEC 不代签、只导锚。**每租户同一时间只能有一个生效 `ENROLLMENT_CA.source`**；旧锚仅以 `ROTATING` 验签 **≤7d**（H-8①），到期 `RETIRED`。
```

#### P-C4-04 S §2.4 表结构：锚与 binding 补字段

**位置**：S §2.4 `sec_trust_anchor` 与 `sec_ca_binding` 定义（L159–193）。

在 `sec_trust_anchor` 的 `status` 行后追加：

```text
  rotating_started_at  TIMESTAMPTZ           -- 进入 ROTATING 的时点
  rotating_ends_at     TIMESTAMPTZ           -- = min(原 not_after, 切换时点+7d)；到期 RETIRED
  verification_only    BOOLEAN NOT NULL DEFAULT false -- ROTATING=true：只验签、不签发
```

在 `sec_ca_binding` 的 `revision` 行后追加：

```text
  trust_epoch          INT NOT NULL DEFAULT 1 -- 锚状态单调计数：binding 切换/ROTATING/RETIRED/REVOKED +1
```

并在 DDL 后追加约束：

```text
-- 硬约束：ROTATING 窗口 ≤7d（H-8①）
CHECK (rotating_ends_at IS NULL OR rotating_ends_at <= rotating_started_at + interval '7 days')
```

> 作用域：`rotating_started_at/rotating_ends_at/verification_only` 只对 `anchor_type=MTLS_CA`（CA source 切换）生效；`NODE_IDENTITY` 的密钥轮换沿用 B8 §4.2 的 `gracePeriodSeconds`，**不受本文 7d 约束**（其窗口由 SEC 另定）。

#### P-C4-05 S §2.5 规则 9.b

**原文（锚点）**：

```text
   b. 租户级 binding 存在时，**平台 binding 对该租户不参与签发**（不允许两个 source 同时可签发）；已签发证书在 `notAfter` 前仍可验签（避免瞬间全断），旧锚置 `ROTATING` 且 `not_after ≤ 切换时点 + 90d`，到期 `RETIRED`。
```

**替换为**：

```text
   b. 租户级 binding 存在时，**平台 binding 对该租户不参与签发**（不允许两个 source 同时可签发）。
      切换提交时（单事务 + CAS）：
      - 旧 binding 的锚：`status=ROTATING`、`verification_only=true`、`rotating_started_at=switchedAt`、`rotating_ends_at = min(anchor.not_after, switchedAt + 7d)`；旧 source **立即**停止签发。若 `min(...) ≤ switchedAt`（旧锚已过期）→ **直接 `RETIRED`**，不产生 ROTATING 窗口。
      - 新 binding 的锚：`status=TRUSTED`、`verification_only=false`；`sec_ca_binding.trust_epoch += 1`（单调，不回退）。
      - 任一时刻“可签发” anchor 必须恰好 1 个；机读校验 `SEC_CA_DUAL_SOURCE_ACTIVE`。
      - `ROTATING` 窗口 **≤7d**（H-8①）；到期由定时任务置 `RETIRED`，**不得**自动延期，**也不得**由 `sec.ca.manage` 自行延期；如确需超过 7d，必须由 Human 重新决策。
      窗口内：旧锚签发的证书在**未被吊销**时仍可验签（避免切换瞬间全断）；窗口结束后：仍链到旧锚的证书 → 验签方 `UNKNOWN`（时效性不可判定，fail-closed：拒绝新任务、不终止运行中；运行中按 Lease TTL 到期终止）。
      两条独立失效路径 **不得合并**：
      ① **吊销**（`REVOKED`/CRL 命中）→ 安全失败（M-07，`revocationEpoch+1`，立即终止）；
      ② **旧锚窗口结束/证书过期**（非吊销）→ 时效性 `UNKNOWN`（P3 §1.1，不 bump `revocationEpoch`，不终止运行中）。
```

#### P-C4-06 S §2.5 追加规则 10（trustEpoch）

在规则 9 后追加：

```text
10. **trustEpoch 规则（C-4）**：
    a. `sec_ca_binding.trust_epoch` 是每 `scope_key` **单调递增**的信任状态版本，初始 1；禁止回退/重置。
    b. +1 时机：binding 切换提交；锚 `TRUSTED→ROTATING`；`ROTATING→RETIRED`；锚 `REVOKED`；CA 密钥泄露/紧急轮换。
    c. **计划内轮换只 bump `trust_epoch`，不 bump `revocationEpoch`**（轮换不是授权撤销）；**CA 密钥泄露/锚 REVOKED 同时 bump 两者**（前者失效信任，后者触发 M-07 终止）。
    d. 验签证据必须记录 `trustEpoch`；本地快照带 `trustEpoch` 与吊销水位；收到更高 `trustEpoch` 广播后，旧快照一律 `UNKNOWN`。
    e. 快照仅可加速 PASS，**不得**用低 `trustEpoch` 快照放行高 epoch 的锚状态。
```

#### P-C4-07 S §2.6 错误码追加

在 S §2.6 错误码表末行（`BREAK_GLASS_REVIEW_PENDING`）后追加：

```text
| `CA_ROTATING_WINDOW_EXCEEDED` | 409 | 旧锚 ROTATING 窗口 >7d（机读校验拒绝） |
| `TRUST_ANCHOR_RETIRED` | 503 | 证书仍链到已 RETIRED 的旧锚（UNKNOWN，fail-closed：只拒新任务） |
```

#### P-C4-08 S §2.8 快照步骤：加 trustEpoch/水位

**原文（锚点，步骤 3）**：

```text
| 3 | SEC 不可达/超时 → 查本地快照：仅当 `snapshot.issuedAt/expiresAt` 有效且**判定结果为 PASS** 时可放行；`FAIL` 一律拒绝；快照**不含**的吊销对象按 `UNKNOWN` 处理 |
```

**替换为**：

```text
| 3 | SEC 不可达/超时 → 查本地快照：仅当 ① `issuedAt/expiresAt` 有效、②判定结果为 `PASS`、③ `snapshot.trustEpoch == 本地已见最高 trustEpoch`、④ `snapshot.revocationWatermark ≥ 本地已见最高吊销水位` 时放行；`FAIL` 一律拒绝；快照不含的吊销对象/旧锚证书按 `UNKNOWN` 处理 |
```

在步骤 6 后追加步骤 7：

```text
| 7 | 旧锚 `RETIRED` 后仍链到旧锚的证书 → `UNKNOWN`（时效性，不终止运行中）；若同时 CRL 命中 → `FAIL`（安全失败，M-07） |
```

并在下方 bullet 追加：

```text
- 快照必须带 `trustEpoch` 与 `revocationWatermark`（C-4）；低 epoch/低水位的快照不得放行。
- `revocationWatermark` = SEC 吊销广播的**单调吊销序号**（`revocationSeq`，按租户）在快照生成时的最高值；与 P4 的 `revocationEpoch`（授权撤销，DELIV 维护）**不同**。`revocationSeq` 的实现（存储/并发/断线补推）属 SEC-3 范围，本文只要求快照携带水位；在 SEC 确认前该字段为**提案**。
```

#### P-C4-09 S §2.13 T-2 行

**原文（锚点）**：

```text
| T-2 | 证书有效期/轮换提前量/overlap | **90d / 60d / 7d**（策略值，S-F） | **已决**；实测不改策略值 |
```

**替换为**：

```text
| T-2 | 证书有效期/轮换提前量/overlap | **90d / 60d / 7d**（策略值，S-F）；旧锚 `ROTATING` 窗口 **≤7d**（H-8①，与 overlap 同一值） | **已决**；实测不改策略值；7d 窗口为硬上限，不得延长 |
```

#### P-C4-10 S §6 验收 3

**原文（锚点）**：

```text
3. **单一 source**：同租户再激活第二个 source → `409 CA_SOURCE_CONFLICT`；机读校验能检出 `SEC_CA_DUAL_SOURCE_ACTIVE`。
```

**替换为**：

```text
3. **单一 source + 7d 窗口**：同租户再激活第二个 source → `409 CA_SOURCE_CONFLICT`；机读校验检出 `SEC_CA_DUAL_SOURCE_ACTIVE`；切换后旧锚 `ROTATING` 且 `rotating_ends_at ≤ switchedAt+7d`；窗口内旧证书可验签、窗口后 → `UNKNOWN`（不终止运行中）；`CA_ROTATING_WINDOW_EXCEEDED` 生效。
```

#### P-C4-11 S §2.14 "已定"列表

**原文（锚点）**：

```text
- **已定（Human 2026-11-12）**：S-A 平台 CA + import 二期 + 单一 source；S-B M1+快照；S-C 方案 1 + P05/P11 + R-05 202；S-D 事件号规则；S-E 7 Action + SoD；S-F 策略值（90d/60d/7d/15min/24h）。
```

**替换为**：

```text
- **已定（Human 2026-11-12）**：S-A 平台 CA + import 二期 + 单一 source + **旧锚 ROTATING ≤7d（H-8①）**；S-B M1+快照；S-C 方案 1 + P05/P11 + R-05 202；S-D 事件号规则；S-E 7 Action + SoD；S-F 策略值（90d/60d/7d/15min/24h）。
```

#### P-C4-12 S §7 追加残余风险行

```text
| R-1（残余风险，不重新拍板） | 旧锚窗口 7d 要求所有受影响节点在 7d 内完成换发/复证；未完成 → 该节点新任务 `UNKNOWN` 阻断（不终止运行中）。需 SEC 给出批量换发运营方案与监控 | 接受（H-8① 已定 7d，不重开） | SEC + 平台运维 |
```

#### P-C4-13 S-F 表格追加一行说明

在 S §1.6 "新旧证书重叠 7d"行后追加：

```text
| | **旧锚 ROTATING 窗口**（验签宽限） | **≤7d**（与 overlap 同一值，H-8①） | Human（已定）；不得延长 |
```

### 4.4 验收

1. 切换后：旧锚 `ROTATING`、`verification_only=true`、`rotating_ends_at ≤ switchedAt+7d`；新锚唯一可签发。
2. 窗口内：旧证书（未吊销）验签 PASS；窗口后：`UNKNOWN`（新任务拒绝、运行中不终止）；若 CRL 命中 → `FAIL` + M-07。
3. `trustEpoch` 单调；切换/ROTATING/RETIRED 各 +1；计划内轮换不 bump `revocationEpoch`；CA 泄露两者都 bump。
4. 快照低 epoch/低水位 → `UNKNOWN`；不得用旧快照放行。
5. 机读校验：`SEC_CA_DUAL_SOURCE_ACTIVE`、`CA_ROTATING_WINDOW_EXCEEDED` 能检出。

### 4.5 不覆盖 / 残余风险

- 90d 证书有效期、60d 轮换提前量不变；7d 只是旧锚验签窗口，不再与 90d 绑定。
- 7d 是运营硬约束：节点量大时需分批换发；未完成节点会被 `UNKNOWN` 阻断新任务，属于 H-8① 的接受面，不是新安全漏洞。
- `TRUST_SNAPSHOT` purpose 是否新增仍待 SEC（S-1）；本文只定义快照必须携带 `trustEpoch`/`revocationWatermark`。

---

## 5. C-5：P5 与 PD Action 集合

### 5.1 缺陷复述

P5 §5 的影响判断是：

- "Human 已批 C-01：不变（仅加 `owner` 元数据）"；
- "SEC 注册表：增量（3~4 条新 Action + `owner` 列）"；
- "PD 页面：只加 `owner` 展示列；按钮文案不变"。

二轮校验已证明 PD 实际 Action 集合超出 P5 清单（RUN ≥4 个 `run.*`、AUTO 4 个 `dispatch.*`、MKT 若干未登记）。本轮进一步发现：**PD-SEC / PD-GW / PD-DELIV 也有未登记 Action**，且存在跨包命名冲突（`mkt.audit.*` vs `sec.audit.*`、`mkt.session.*` 缺失、`mkt.tool.*` 缺失、`mkt.task.start` 退役未落实）。

### 5.2 盘点方法与范围

- 范围：`architect/` 契约 + `pd-mkt/`、`pd-auto/`、`pd-run/`、`pd-flt/`、`pd-sec/`、`pd-gw/`、`pd-deliv/` 的 handoff / IA / state matrix / interaction spec。
- 方法：正则提取 `\b(?:mkt|run|sec|dsh)\.[a-z]…` 形式的 token，再人工排除配置项/队列名/工具 ID/指标名；逐条判断"读/命令/审批权限"与对象权威。
- 证据命令（工作目录 `.tasks/review/EAAGP-004-v2`）：

```powershell
$rx = '\b(?:mkt|run|sec|dsh)\.[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){1,3}\b'
Get-ChildItem pd-mkt,pd-auto,pd-run,pd-flt,pd-sec,pd-gw,pd-deliv -Recurse -Filter *.md -File |
  ForEach-Object { Select-String -Path $_.FullName -Pattern $rx -AllMatches } |
  ForEach-Object { $_.Matches.Value } | Group-Object | Sort-Object Name
```

> **效力声明**：下表 `S` = **设计种子**（joint-check §4.2 / sec-read-models §4.3 / S-E / adr-bulk-revoke §4.2），**不是 SEC 注册表现状**。SEC 注册表**零改动**，本轮**不宣称任何 Action 已 `REGISTERED`**。

### 5.3 全模块 Action 盘点（canonical 74 条）

图例：**S** = 设计种子；**N** = 本轮新增/登记缺口；**owner** = 建议权威模块（`owner` 元数据，不代表命名前缀）。

#### A. SEC（19：15 S + 4 N）

| # | Action | 对象/用途 | 来源 | owner | 处置 |
|---|---|---|---|---|---|
| 1 | `sec.approval.read` | 审批中心读 | S | SEC | 保留 |
| 2 | `sec.approval.create` | 领域服务建审批 | S | SEC | 保留（浏览器不持有） |
| 3 | `sec.approval.decide` | 审批决策 | S | SEC | 保留 |
| 4 | `sec.approval.withdraw` | 申请人撤回 | S | SEC | 保留（flag 控制） |
| 5 | `sec.principal.read` | 主体/岗位读 | S | SEC | 保留 |
| 6 | `sec.principal.sync` | 重查来源 | S | SEC | 保留 |
| 7 | `sec.revocation.read` | 撤权读模型（H-3 收敛目标） | S | SEC | 保留 |
| 8 | `sec.revocation.approve` | Grant/批量撤权审批 | S | SEC | 保留（对象≠DSH 资源） |
| 9 | `sec.bulk-revocation.read` | 批量撤权读 | S | SEC | 保留 |
| 10 | `sec.bulk-revocation.retry` | 失败项重试 | S | SEC | 保留 |
| 11 | `sec.key.read` | 密钥读 | S | SEC | 保留 |
| 12 | `sec.key.manage` | 密钥管理 | S | SEC | 保留 |
| 13 | `sec.action.read` | Action 注册表读 | S | SEC | 保留 |
| 14 | `sec.audit.read` | 审计读 | S | SEC | 保留 |
| 15 | `sec.audit.export` | 审计导出 | S | SEC | 保留（导出授权 OPEN） |
| 16 | `sec.ca.manage` | CA/锚轮换、source 切换 | N | SEC | 新增 |
| 17 | `sec.resource.revoke.approve` | DSH 资源吊销审批（S-C） | N | SEC | 新增 |
| 18 | `sec.resource.revoke.breakglass` | 资源吊销 break-glass | N | SEC | 新增 |
| 19 | `sec.compensation.approve` | 补偿处置审批（H-3 C-1） | N | SEC | 新增 |

#### B. MKT 核心（26：18 S + 8 N）

| # | Action | 对象/用途 | 来源 | owner | 处置 |
|---|---|---|---|---|---|
| 20 | `mkt.grant.read` | UsageGrant 读 | S | MKT | 保留 |
| 21 | `mkt.grant.request` | 申请/提交 | S | MKT | 保留 |
| 22 | `mkt.grant.revoke` | 单 Grant 撤权 | S | MKT | 保留 |
| 23 | `mkt.grant.approve` | Grant 审批 | S | MKT | 保留 |
| 24 | `mkt.grant.bulk-revoke.request` | 批量撤权申请 | S | MKT | 保留 |
| 25 | `mkt.grant.manage` | 重试激活/管理（PD-MKT） | N | MKT | 新增（低风险写） |
| 26 | `mkt.automation.subscribe` | 订阅创建/提交 | S | MKT | 保留 |
| 27 | `mkt.automation.approve` | 订阅审批（canonical） | S | MKT | 保留；`mkt.automation.subscribe.approve` 为 alias |
| 28 | `mkt.automation.manage` | 编辑/暂停/恢复 | S | MKT | 保留 |
| 29 | `mkt.automation.read` | 订阅读 | S | MKT | 保留 |
| 30 | `mkt.automation.trigger` | 手动触发（一期不开放，G1） | S | MKT | 保留但不可用 |
| 31 | `mkt.automation.terminate` | Event 终止命令 | S | RUN | 保留（命令入口） |
| 32 | `mkt.automation.review` | 复核队列读+决策（H-3 一期不拆） | S | RUN | 保留 |
| 33 | `mkt.listing.review` | 上架审核 | S | MKT | 保留 |
| 34 | `mkt.listing.read` | 我的上架读 | N | MKT | 新增 |
| 35 | `mkt.listing.create` | 创建上架/修订 | N | MKT | 新增 |
| 36 | `mkt.listing.update` | 保存修订 | N | MKT | 新增 |
| 37 | `mkt.listing.submit` | 提交审核 | N | MKT | 新增 |
| 38 | `mkt.listing.unlist` | 下架 | N | MKT | 新增 |
| 39 | `mkt.catalog.read` | 市场目录/详情/能力投影 | S | MKT | 保留 |
| 40 | `mkt.pool.read` | 池读（MKT/FLT/AUTO 消费） | S | FLT | 保留 |
| 41 | `mkt.pool.manage` | 池定义/配置/暂停/排空/关闭 | S | FLT | 保留 |
| 42 | `mkt.resource.read` | 资源读 | S | FLT | 保留 |
| 43 | `mkt.resource.manage` | 资源非吊销管理（注册/心跳/轮换） | S | FLT | 保留 |
| 44 | `mkt.resource.suspend` | 资源暂停（S-E 拆分） | N | FLT | 新增 |
| 45 | `mkt.resource.revoke.request` | 发起资源吊销（202） | N | FLT | 新增 |

#### C. Session（5 N；owner DELIV）

| # | Action | 对象/用途 | 来源 | owner | 处置 |
|---|---|---|---|---|---|
| 46 | `mkt.session.create` | E-01 创建会话（P8 canonical） | N | DELIV | 新增 |
| 47 | `mkt.session.read` | E-02/E-06 会话/manifest 读 | N | DELIV | 新增 |
| 48 | `mkt.session.ready` | E-03 上报 Ready 证据 | N | DELIV | 新增 |
| 49 | `mkt.session.heartbeat` | E-04 续租/心跳 | N | DELIV | 新增 |
| 50 | `mkt.session.terminate` | E-05/T-01 终止会话 | N | DELIV | 新增 |

#### D. AUTO 调度（4 N；owner AUTO）

| # | Action | 对象/用途 | 来源 | owner | 处置 |
|---|---|---|---|---|---|
| 51 | `mkt.automation.dispatch.read` | 调度队列读 | N | AUTO | 新增 |
| 52 | `mkt.automation.dispatch.cancel` | 取消排队 | N | AUTO | 新增 |
| 53 | `mkt.automation.dispatch.retry` | 重试（同 dispatchKey） | N | AUTO | 新增 |
| 54 | `mkt.automation.dispatch.replay` | 死信重放（同 dispatchKey） | N | AUTO | 新增；`mkt.automation.replay` 为 alias |

#### E. GW 工具网关（13 N；owner GW，PD-GW 提案）

| # | Action | 对象/用途 | 来源 | owner | 处置 |
|---|---|---|---|---|---|
| 55 | `mkt.tool.read` | 工具注册表读 | N | GW | 新增 |
| 56 | `mkt.tool.manage` | 工具/版本管理 | N | GW | 新增 |
| 57 | `mkt.tool.activate` | 激活版本 | N | GW | 新增 |
| 58 | `mkt.tool.revoke` | 吊销工具版本 | N | GW | 新增 |
| 59 | `mkt.tool.review` | 高风险工具激活审批（GW 建议） | N | GW | 新增（**条件**：OQ-GW-01；不采纳则不登记） |
| 60 | `mkt.tool.grant.read` | ToolGrant 读 | N | GW | 新增 |
| 61 | `mkt.tool.grant.revoke` | 撤销 ToolGrant | N | GW | 新增 |
| 62 | `mkt.tool.grant.create` | 创建 ToolGrant（原 `mkt.tool.grant`） | N | GW | 新增（改名后登记） |
| 63 | `mkt.tool.execute` | 本地执行证据上报 | N | GW | 新增 |
| 64 | `mkt.tool.executor.read` | 执行器健康读/探测 | N | GW | 新增 |
| 65 | `mkt.tool.health.manage` | 禁用 LOCAL/健康管理 | N | GW | 新增 |
| 66 | `mkt.tool.evidence.read` | 工具证据读 | N | GW | 新增 |
| 67 | `mkt.tool.evidence.export` | 工具证据导出 | N | GW | 新增 |

#### F. FLT / DSH 资源身份（3 S；owner FLT）

| # | Action | 对象/用途 | 来源 | owner | 处置 |
|---|---|---|---|---|---|
| 68 | `dsh.resource.register` | 资源注册 | S | FLT | 保留 |
| 69 | `dsh.resource.attest` | 复证 | S | FLT | 保留 |
| 70 | `dsh.resource.heartbeat` | 心跳 | S | FLT | 保留 |

#### G. RUN（4 N；owner RUN）

| # | Action | 对象/用途 | 来源 | owner | 处置 |
|---|---|---|---|---|---|
| 71 | `run.run.read` | 运行监控/详情读 | N | RUN | 新增 |
| 72 | `run.evidence.read` | 运行证据读/下载 | N | RUN | 新增 |
| 73 | `run.termination.read` | 终止记录/证据摘要读 | N | RUN | 新增（H-3） |
| 74 | `run.compensation.read` | 补偿台账读 | N | RUN | 新增（H-3） |

**计数**：canonical **74**（含 GW 条件项 `mkt.tool.review`）= 种子 **36**（SEC 15 + MKT 18 + DSH 3）+ 新增 **38**（SEC 4 + MKT 8 + Session 5 + AUTO 4 + GW 13 + RUN 4）。若 OQ-GW-01 不采纳高风险工具审批，则 `mkt.tool.review` 不登记，canonical 降为 **73**（新增 37）。
> `canonical` 仅表示"SEC 登记前必须覆盖的全集"，**不是** SEC 已批准清单；登记顺序与 risk/kind 由 SEC 定。
**独立条件项（另计 1）**：`run.lease.read` —— 若 A5 保留 RUN-07/08 只读 Lease 页面则新增；若按 RUN-R3 撤销页面则不登记。

> `mkt.task.start` **不在 canonical 74 内**：P8 §4.3 已把 E-01 的 Action 定为 `mkt.session.create`，`mkt.task.start` 标 `DEPRECATED`（见 §5.4）。

### 5.4 收敛 / 废弃 / 别名（不在 74 内，但登记前必须处置）

| # | 旧名/歧义 | 处置 | 依据/影响 |
|---|---|---|---|
| 1 | `mkt.revocation.read` | **DEPRECATED → `sec.revocation.read`** | H-3；PD-SEC 01 L41/04 L85/06 L23-L24 需改 |
| 2 | `mkt.revocation.manage` | 拆分：读→`sec.revocation.read`；命令→`mkt.grant.revoke`（单）/`mkt.grant.bulk-revoke.request`（批量） | 无独立对象；PD-SEC 04 需改 |
| 3 | `mkt.audit.read` | **收敛 → `sec.audit.read`** | A3 市场审计归 SEC；PD-AUTO/DELIV 需改 |
| 4 | `mkt.audit.export` | **收敛 → `sec.audit.export`** | 同上；存量架构文档需改 |
| 5 | `mkt.compensation.read` | **收敛 → `run.compensation.read`** | H-3；immediate-termination T-05 需改 |
| 6 | `run.review.read` | **不新增**；读+决策统一 `mkt.automation.review` | H-3 "一期不拆" |
| 7 | `run.review.decide` | **不新增**；决策统一 `mkt.automation.review` | 同上 |
| 8 | `run.run.control` | 终止命令→`mkt.automation.terminate`（Event）/`mkt.session.terminate`（Session）；预检只读→`run.run.read` | P5 §4.4；RUN 页面需改 |
| 9 | `run.compensation.manage` | 拆分：读→`run.compensation.read`；处置→`sec.compensation.approve` | H-3 C-1；RUN 页面需改 |
| 10 | `mkt.task.start` | **DEPRECATED**；E-01 用 `mkt.session.create` | P8 §4.3；MKT DSH-07 需改 |
| 11 | `mkt.automation.replay` | **alias → `mkt.automation.dispatch.replay`** | P9 L191/314/358 需改；避免两条登记 |
| 12 | `mkt.automation.subscribe.approve` | **alias → `mkt.automation.approve`** | PD-SEC 01/06/12、adr-bulk-revoke §4.1 需改；kind=`market-automation-subscribe` 已足够区分 |
| 13 | `mkt.tool.grant`（创建） | 登记名改为 `mkt.tool.grant.create` | PD-GW 06 L289 需改；避免与 `mkt.tool.grant.read` 混淆 |
| 14 | `mkt.install.*`、`mkt.package.*`、`market-install` | **DEPRECATED/范围外** | joint-check §4.2 规则 2；本轮不登记 |
| 15 | `sec.trust.verify` | **不登记**（一期服务间 mTLS） | S §2.6；若 SEC 要求 Action 化另议 |
| 16 | `sec.revocation.approve` vs `sec.resource.revoke.approve` | **并存，不合并**：前者=Grant/批量撤权；后者=DSH 资源吊销（S-C） | 对象不同；登记时 `resource_type` 必须区分 |

**命名争议处理原则**：

1. 每组只能有**一条** canonical 登记；另一条只能作 `aliases[]`/`DEPRECATED`，**不得两条都 `REGISTERED`**。
2. `mkt.automation.approve` vs `mkt.automation.subscribe.approve`：本文建议前者 canonical（种子口径），后者 alias；若 SEC 认为后者更清晰，可反向，但必须同步 PD-SEC/adr，且只登记一条。
3. `mkt.automation.replay` vs `mkt.automation.dispatch.replay`：本文建议后者 canonical（与 `dispatch.*` 同族），前者 alias；P9 与 PD-AUTO 必须统一。
4. `run.review.read`/`run.review.decide` 不拆（H-3）带来的读/命令同权限风险，由 PDP `reviewerRole` + "复核人 ≠ 发起人/申请人" SoD 校验承载；若 SEC 要求拆，需 Human 扩展 H-3，不在本轮擅自新增。

### 5.5 非 Action 标识（排除，防止误登记）

| token | 实际性质 | 处理 |
|---|---|---|
| `sec.resource.revoke.sod` | PDP 配置项（SoD 约束） | 不作为 Action；登记为策略配置 |
| `sec.approval.allowProposed` / `sec.actionRegistry.enforce` | 开关/校验配置 | 不作为 Action |
| `mkt.activationReceipt.producer` / `sec.activationReceipt.consumer` / `sec.activation.receipt.dlq` | 组件/队列名 | 不作为 Action |
| `flt.pool.enabled` / `flt.resource.enabled` | feature flag | 不作为 Action |
| `dsh.base.shell` | DSH 工具/能力 ID | 不作为 Action |
| `mkt.me.capabilities` | G-08 能力投影端点 | 不作为 Action（读接口） |
| `market-install` | 历史 approval kind | 已 `DEPRECATED` |

### 5.6 影响更正（替换 P5 §5）

| 影响面 | P5 原文 | 实际（C-5 盘点） |
|---|---|---|
| Human 已批 C-01 | 不变（仅加 `owner` 元数据） | **命名方案 A 不变**（不改 `mkt.*` 前缀）；但登记量从"3～4 条"变为 **38 条新增（另 1 条件）** |
| SEC 注册表 | 增量（3～4 条新 Action + `owner` 列） | **36 条种子补 `owner` + 38 条新增 + 13 组收敛/废弃/别名**；分 3 批登记 |
| PD 页面 | 只加 `owner` 展示列；按钮文案不变 | **7 个 PD 包**（MKT/AUTO/RUN/FLT/SEC/GW/DELIV）需改：13 组 Action 改名/收敛，涉及按钮、验收、截图、深链 |
| T4-CGATE | 机读校验增加 `owner` 必填 | `owner` 必填 + canonical allowlist + `ACTION_NOT_REGISTERED` + alias 解析 + 机读校验（`SEC_CA_*` 同类） |
| 审计/事件 | 事件名不受影响 | 历史审计里的旧 Action 名必须可 alias 解析；新代码不得依赖 alias |
| 风险 | 命名与归属不一致（需文档解释） | **登记工作量与排期被 P5 低估**；未登记 Action 上线即 403，会阻塞 4 PD 验收；`mkt.session.*`/`mkt.tool.*` 缺失是新的阻塞点 |
| 批次建议 | — | 批次 1：36 条种子 + `owner`（解阻现有页面）；批次 2：38 条新增命令（解阻新页面）；批次 3：条件项/GW 后置（但不得宣称已登记） |

### 5.7 精确补丁

#### P-C5-01 P5 §0 一句话结论

**原文（锚点）**：

```text
按"**每个对象只有一个权威模块**"给 5 个对象定权威：… Action 命名**分两步**：① 已登记/已进入 C-01 种子的前缀（`mkt.*`/`dsh.*`/`sec.*`）**一期不改名**，只补注册表 `owner` 元数据；② 尚未登记的对象（TerminationRecord 读、Compensation）新增最小 Action，按对象权威模块命名。**是否改名（Option B）需要 Human 扩展 C-01**，本文件不代替拍板。
```

**替换为**：

```text
按"**每个对象只有一个权威模块**"给对象定权威：Pool/Resource → **FLT**；ReviewTask/TerminationRecord/Compensation → **RUN**；Session/Lease → **DELIV**；ReviewTask 的复核复用 `mkt.automation.review`；ToolRegistry/ToolGrant → **GW**（PD-GW 提案，待确认）。Action 命名**方案 A（H-3）**：已登记/已进入 C-01 种子的前缀（`mkt.*`/`dsh.*`/`sec.*`）**一期不改名**，注册表补 `owner` 元数据；新对象按对象权威模块命名（`run.*`/`sec.*`）。**全模块盘点后**：canonical 74 条 = 种子 36 + 新增 38（另 1 条件）；P5 原"只加 owner / 新增 3～4 条"的影响判断不成立，见 `third-round/c1-c5-fix.md` §5.3/§5.6。
```

#### P-C5-02 P5 §4.1 表：修正 revocation 行

**原文（锚点）**：

```text
| `mkt.revocation.read` | 撤权读模型 | **SEC**（建议改 `sec.revocation.read`） | 读 | PD 提案，冲突待收敛 |
```

**替换为**：

```text
| `sec.revocation.read` | 撤权读模型 | **SEC** | 读 | H-3 已定：`mkt.revocation.read` **DEPRECATED**，新代码只用 `sec.revocation.read`；PD-SEC 需改 |
```

#### P-C5-02b P5 §2 对象权威表追加 Session / Tool 行

在 P5 §2 表末追加：

```text
| **Session**（会话创建/Ready/心跳/终止命令） | **DELIV** | `deliv_session` | E-01～E-06（DELIV） | RUN（Task 绑定）、SEC（审计）、FLT（资源门禁） | F2、P8、`ready-evidence-schema.md` |
| **ToolRegistry / ToolGrant / ToolEvidence** | **GW**（PD-GW 提案，待 P5 扩展确认） | `market_tool*` / `tool_grant` | GW 管理 API | RUN/FLT/SEC（只读/审计） | PD-GW §3；`tool-execution-modes.md` |
```

#### P-C5-02c P5 §3.1 "优点"：修正"PD 不用重命名"

**原文（锚点）**：

```text
**优点**：不动 Human 已批 C-01；PD 页面已按 `mkt.*` 画的按钮不用重命名；注册表一次性加 `owner` 元数据即可。
```

**替换为**：

```text
**优点**：不动 Human 已批 C-01；**已登记种子前缀**不改名；但**未登记**的 `mkt.*`（`listing.*`/`session.*`/`tool.*`/`dispatch.*`）仍需新增登记，旧名/冲突名需收敛（C-5：实际新增 38 条、另 1 条件）。
```

#### P-C5-03 P5 §4.2 ReviewTask 细化

**原文（锚点）**：

```text
| `mkt.automation.review`（保留） | 复核队列读 + 决策（一期沿用） | 若 SEC 要求读写分离，拆 `run.review.read`（新）+ `mkt.automation.review`（命令） |
| `run.review.read`（可选新增） | 只读复核队列/详情 | 仅当 SEC 要求读/命令分离时新增 |
```

**替换为**：

```text
| `mkt.automation.review`（唯一） | 复核队列读 + 决策（H-3：一期**不拆**） | 只登记这一条；`run.review.read`/`run.review.decide` **不新增**，PD 的旧名按 alias 处理 |
```

#### P-C5-04 P5 §4.3 Compensation 子方案

**原文（锚点，C-1/C-2 两行）**：

```text
| **C-1（推荐）** | 读：`run.compensation.read`（新）；处置：`sec.compensation.approve`（新，走 **approvals 现有链**，不新增 kind，复用 `approval_type` 语义） | 职责分离清晰（RUN 台账 / SEC 审批）；不新增第 5 类 kind | 需要 SEC 确认 `approvals` 可承载"compensation"类型而不新增 kind；OQ-SEC-07 仍 OPEN |
| C-2 | 读/命令：`run.compensation.read` + `run.compensation.manage`（双人 + 审计，不进审批中心） | 一期最轻 | 无审批链，合规上弱；与 P05/P06 审批中心割裂 |
```

**替换为**：

```text
| **C-1（H-3 已定）** | 读：`run.compensation.read`（新）；处置：`sec.compensation.approve`（新，走 **approvals 现有链**，不新增 kind，复用 `approval_type` 语义） | 职责分离清晰（RUN 台账 / SEC 审批）；不新增第 5 类 kind | 需要 SEC 确认 `approvals` 可承载"compensation"类型而不新增 kind；OQ-SEC-07 仍 OPEN |
| C-2（不采纳） | ~~`run.compensation.manage`~~ | — | 与 H-3 冲突；不登记 |
```

#### P-C5-05 P5 §4.5 注册表拟登记条目：改为"增量清单 + 指向全量盘点"

**位置**：P5 §4.5 表（L121–137）。

**替换为**：

```text
全量 canonical 74 条见 `third-round/c1-c5-fix.md` §5.3 表 A（A～G）；本节只列**增量与 owner 回填**，不重复 74 行。

**批次 1：36 条种子补 `owner`（不改名）**
- SEC 15 条：`sec.approval.*`、`sec.principal.*`、`sec.revocation.read/approve`、`sec.bulk-revocation.read/retry`、`sec.key.read/manage`、`sec.action.read`、`sec.audit.read/export`。
- MKT 18 条：`mkt.grant.read/request/revoke/approve/bulk-revoke.request`、`mkt.automation.subscribe/approve/manage/read/trigger/terminate/review`、`mkt.listing.review`、`mkt.catalog.read`、`mkt.pool.read/manage`、`mkt.resource.read/manage`。
- DSH 3 条：`dsh.resource.register/attest/heartbeat`。

**批次 2：38 条新增**
- SEC 4：`sec.ca.manage`、`sec.resource.revoke.approve`、`sec.resource.revoke.breakglass`、`sec.compensation.approve`。
- MKT 8：`mkt.grant.manage`、`mkt.listing.read/create/update/submit/unlist`、`mkt.resource.suspend`、`mkt.resource.revoke.request`。
- Session 5：`mkt.session.create/read/ready/heartbeat/terminate`。
- AUTO 4：`mkt.automation.dispatch.read/cancel/retry/replay`。
- GW 13：`mkt.tool.read/manage/activate/revoke/review`、`mkt.tool.grant.read/revoke/create`、`mkt.tool.execute`、`mkt.tool.executor.read`、`mkt.tool.health.manage`、`mkt.tool.evidence.read/export`（其中 `mkt.tool.review` 条件：OQ-GW-01）。
- RUN 4：`run.run.read`、`run.evidence.read`、`run.termination.read`、`run.compensation.read`。

**批次 3：条件 1 条**
- `run.lease.read`：仅当 A5 保留 RUN-07/08 只读 Lease 页面时登记；否则不登记。

> **禁止**：本文件不写注册表、不声称已登记、不改 `PROPOSED_NOT_REGISTERED` 的页面标注。
```

#### P-C5-06 P5 §5 影响分析表

**原文（锚点，整表）**：

```text
| 影响面 | 方案 A | 方案 B |
|---|---|---|
| Human 已批 C-01 | 不变（仅加 `owner` 元数据） | **需 Human 重新确认** |
| SEC 注册表迁移 | 增量（3~4 条新 Action + `owner` 列） | 重命名 + `aliasOf` + 迁移脚本 + 旧名映射（AC-1） |
| PD 页面（MKT/AUTO/RUN/SEC P10） | 只加 `owner` 展示列；按钮文案不变 | 全量按钮/文案/截图/Action 名返工 |
| T4-CGATE | 机读校验增加 `owner` 必填 | 需新旧名映射规则 + 兼容窗口 |
| 审计/事件 | 事件名不受影响（Action 名不写进业务事件） | 历史审计里旧 Action 名需可查（只读映射） |
| 风险 | 命名与归属不一致（需文档解释） | 重开已关闭决策 + 兼容期长 |
```

**替换为**：

```text
| 影响面 | 方案 A（H-3 已定） | 方案 B（不采纳） |
|---|---|---|
| Human 已批 C-01 | 命名不变；**登记量 = 36 种子补 owner + 38 新增（另 1 条件）**，不是 3～4 条 | **需 Human 重新确认** |
| SEC 注册表迁移 | 36 条补 `owner`；38 条新增；13 组收敛/废弃/别名；分 3 批 | 重命名 + `aliasOf` + 迁移脚本 + 旧名映射（AC-1） |
| PD 页面（MKT/AUTO/RUN/FLT/SEC/GW/DELIV） | **7 个包**需改 13 组 Action 名/收敛；按钮、验收、截图、深链同步 | 全量按钮/文案/截图/Action 名返工 |
| T4-CGATE | `owner` 必填 + canonical allowlist + `ACTION_NOT_REGISTERED` + alias 解析 | 需新旧名映射规则 + 兼容窗口 |
| 审计/事件 | 事件名不受影响；历史审计旧 Action 名必须 alias 可查 | 历史审计里旧 Action 名需可查（只读映射） |
| 风险 | **P5 原影响判断低估**；未登记 Action 上线即 403，阻塞 4 PD 验收；`mkt.session.*`/`mkt.tool.*` 是新增阻塞点 | 重开已关闭决策 + 兼容期长 |
| 批次 | 批次 1：36 种子+owner；批次 2：38 新增；批次 3：条件 1（`run.lease.read`） | — |
```

#### P-C5-07 P5 §6 决策卡：标注 H-3 已决

**原文（锚点，签批行）**：

```text
**签批**：决策人 ______ / 日期 ______ / 结论（接受/修改/拒绝）______ / 修改点 ______
```

**替换为**：

```text
**决策状态（不代签）**：H-1～H-5 已由 Human 于 2026-11-12 决策（`decisions/adopted-decisions.md §7` H-3）：
- H-1 = **A**（`mkt.*` 保留 + 注册表 `owner`）；
- H-2 = **新增** `run.termination.read` / `run.compensation.read`；
- H-3 = **C-1**（`run.compensation.read` + `sec.compensation.approve`）；
- H-4 = **收敛** `mkt.revocation.read` → `sec.revocation.read`；
- H-5 = **一期不拆**（`run.review.read` 不新增，复核统一 `mkt.automation.review`）。

> 本文件不代替 Human 签批；`design-review-decision-table.md` 签批栏仍为空。
```

#### P-C5-08 `sec-read-models.md` §4.1 表结构：加 owner

**原文（锚点）**：

```text
  module              TEXT NOT NULL            -- MKT|AUTO|SEC|RUN|FLT|GW|DELIV|AST
  resource_type       TEXT NOT NULL
```

**替换为**：

```text
  module              TEXT NOT NULL            -- MKT|AUTO|SEC|RUN|FLT|GW|DELIV|AST（历史命名空间）
  owner               TEXT NOT NULL            -- SEC|MKT|AUTO|RUN|FLT|GW|DELIV|AST（对象权威；C-5）
  resource_type       TEXT NOT NULL
```

并在 §4.3 "建议种子"改为：

```text
> 完整 canonical 74 条见 `third-round/c1-c5-fix.md` §5.3；本节不再维护第二份种子清单，避免双源。登记时以该表 + `owner` 为准。
```

#### P-C5-09 P9 重放 Action 名：`mkt.automation.replay` → `mkt.automation.dispatch.replay`

**位置**：P9 L191、L314、L358、L373、L397。

**替换规则**：将上述 5 处的 `mkt.automation.replay` 统一替换为 `mkt.automation.dispatch.replay`（或反向由 SEC 定名；定名前不得同时登记两条）。

**L191 锚点示例**：

```text
| 重放 | 人工动作（AUTO），需 `mkt.automation.replay` 权限（**提案**，见 P5）+ 审计；重放保留原 `dispatchKey`/`eventId`，`attemptNo+1`，使用**当前 ACTIVE revision**（G3/P2） |
```

**替换为**：

```text
| 重放 | 人工动作（AUTO），需 `mkt.automation.dispatch.replay` 权限（**提案**，见 P5）+ 审计；重放保留原 `dispatchKey`/`eventId`，`attemptNo+1`，使用**当前 ACTIVE revision**（G3/P2；C-5 命名收敛） |
```

#### P-C5-10 消费者改名/收敛清单（PD/Manager 执行；本文不改 PD）

| 消费方 | 现用 | 改为 | 位置（示例） |
|---|---|---|---|
| RUN | `run.review.read` / `run.review.decide` | `mkt.automation.review`（读+决策一条） | pd-run/design-handoff L19–20、L149；AUTO 深链不再携带 decision 权限 |
| RUN | `run.run.control` | `mkt.automation.terminate`（Event）/`mkt.session.terminate`（Session）；预检读→`run.run.read` | L18、L147–148 |
| RUN | `run.compensation.manage` | `run.compensation.read` + `sec.compensation.approve` | L21、L151 |
| RUN | `run.run.read` / `run.evidence.read` / `run.termination.read` / `run.compensation.read` | **新增登记**（canonical 74 的 71–74） | 06 §1/§3 |
| RUN | `run.lease.read` | **条件**：撤 Lease 页则不登记；保留只读摘要则登记 | L23–24 |
| MKT | `mkt.task.start`（E-01） | `mkt.session.create` | 01 L56；06 L43、L136 |
| MKT | `mkt.automation.manage`（stop） | 停用用 `mkt.automation.terminate`；暂停/恢复保留 `manage` | 06 L134 |
| MKT | `mkt.listing.read/create/update/submit/unlist`、`mkt.grant.manage` | **新增登记** | 01 L42–43；06 L29–30、L125–130 |
| MKT | `mkt.audit.read`（若有） | `sec.audit.read` | — |
| AUTO | `mkt.automation.dispatch.read/cancel/retry/replay` | **新增登记** | 01/05/06 多处 |
| AUTO | `mkt.automation.replay`（P9 契约） | `mkt.automation.dispatch.replay` | P9 5 处 |
| AUTO | 深链 `run.review.decide` / `run.run.read` | 深链不携带 AUTO 权限；AUTO 只依赖 `mkt.automation.dispatch.read` | 01 L103；06 L117 |
| FLT | `mkt.resource.suspend` / `mkt.resource.revoke.request` | **补设计落点并登记**（S-E） | pd-flt P08/§11 |
| SEC | `mkt.revocation.read` / `mkt.revocation.manage` | `sec.revocation.read`；命令用 `mkt.grant.revoke` / `mkt.grant.bulk-revoke.request` | 01 L41；04 L85；06 L23–24 |
| SEC | `mkt.automation.subscribe.approve` | `mkt.automation.approve`（alias 迁移） | 01 L?；06；12；adr-bulk-revoke §4.1 |
| GW | `mkt.tool.grant`（创建） | `mkt.tool.grant.create` | pd-gw/06 L289 |
| DELIV | `mkt.audit.read` | `sec.audit.read` | pd-deliv 多处 |
| DELIV | `mkt.session.*` | **新增登记**（5 条） | pd-deliv/design-handoff |

#### P-C5-11 T4-CGATE 机读校验（Manager/SEC 执行）

在 T4-CGATE 的 Action 校验中增加（文本要求，非代码）：

```text
1. `owner` 必填（SEC|MKT|AUTO|RUN|FLT|GW|DELIV|AST）；`module` 只作历史命名空间，不参与归属判断。
2. canonical allowlist：以 `third-round/c1-c5-fix.md` §5.3 的 74 条为准；不在 allowlist 的 Action → `ACTION_NOT_REGISTERED`（不得仅靠 `PROPOSED_NOT_REGISTERED` 放行命令）。
3. 唯一 canonical：同一语义只允许一条 `REGISTERED`；旧名只能出现在 `aliases[]`/`DEPRECATED`；机读校验拒绝"两条都 REGISTERED"。
4. `PROPOSED_NOT_REGISTERED` 只可用于 UI 展示/设计评审；用于命令/决策 → 403。
5. 对象区分：`sec.revocation.approve` 的 `resource_type` 必须为 `BULK_REVOCATION`/`USAGE_GRANT`；`sec.resource.revoke.approve` 必须为 `DSH_RESOURCE`；不得混用。
6. 计数回归：种子 36 + 新增 38 = 74（另 1 条件）；文档若再出现"新增 3～4 条"→ 校验失败。
```

### 5.8 验收 / 机读检查

1. **登记完整性**：canonical 74 条中，每条都有 `owner`、`resource_type`、`risk`、`registration_status`；未登记项不得用于生产命令（`ACTION_NOT_REGISTERED`）。
2. **无第二条种子清单**：`sec-read-models.md §4.3` 不再维护独立清单，统一指向 §5.3；防止双源。
3. **无旧名新用**：`mkt.revocation.read`、`mkt.audit.read`、`mkt.compensation.read`、`run.review.decide`、`run.run.control`、`run.compensation.manage`、`mkt.task.start` 在新代码/新页面中**0 使用**（仅 alias 解析历史）。
4. **对象不混**：`sec.revocation.approve`（Grant/批量）与 `sec.resource.revoke.approve`（DSH 资源）不得合并；`mkt.grant.*`（UsageGrant）与 `mkt.tool.grant.*`（ToolGrant）不得混用。
5. **H-11**：AUTO 只读池相关；`mkt.pool.manage` 不授予 AUTO 值班角色。
6. **H-3**：`sec.compensation.approve` 走 approvals 现有链，不新增第 5 类 kind（待 SEC 确认）。
7. **计数断言**：种子 36 + 新增 38 = 74；条件 1；收敛/废弃 13 组；不得再写"新增 3～4 条"。

### 5.9 不覆盖

- 不修改 SEC 注册表/代码/Migration；不登记任何 Action。
- 不修改 PD 文件；消费者改名由 PD 在返工轮执行，Manager 记录。
- `mkt.tool.*` 的 owner=GW 是 PD-GW 提案，P5 尚未正式扩展对象权威；登记前需 P5 下一轮确认（不影响"必须登记"的结论）。
- 方案 B（全量改名）不采纳；不重开 C-01。

---

## 6. 与二轮阻塞清单的映射

### 6.1 本轮已闭环（契约侧）

| 二轮项 | 本轮结果 |
|---|---|
| C-1 | 单出口定稿 + P1/P3 全部补丁 |
| C-2 | gate `EXPIRED` + TaskRun 无 `EXPIRED` + P1/P3 补丁 |
| C-3 | 恢复不新增 attempt + P1/P2 补丁 |
| C-4 | 旧锚 ≤7d + `trustEpoch` + 快照水位 + 两条失效路径 |
| C-5 | canonical 74 条盘点 + P5 `owner`/影响更正 + 13 组改名/收敛 |

### 6.2 仍为阻塞（不属于 C-1～C-5，未在本轮修复）

| 类别 | 事项 |
|---|---|
| 契约 B 类 | C-6 补丁号错引；C-7 `trust-root-contract` 矩阵行 + `sec-read-models` L501 `TERMINATED_PARTIAL`；C-8 `execution-pool §5` 独占；C-9 P-PQ-01 位置；C-10 P6 错指；C-11 页面 ID MKT-11→MKT-10；C-12 `STOPPED_UNEFFECTIVE`；C-13 AUTO P0 错误码 |
| 本文新发现 | P1 §5.3 仍写"待 Human"（H-1=A 已定）；P3 §1.1 硬规则 5 仍写"待 Human 签批"（H-2=B 已定）；P5 §6 决策卡旧文案（P-C5-07 已给）；`mkt.automation.approve` vs `subscribe.approve`；`mkt.revocation.manage` 拆分；`mkt.task.start` 退役未落到 PD；`mkt.session.*`/`mkt.tool.*` 未登记；`run.lease.read` 条件 |
| SEC | SEC-1～SEC-8 全未落；SEC 未会签 P5/S/R-05；`TRUST_SNAPSHOT` purpose、`dsh-auth:verify` Action 化、事件号序列、CA 密钥托管、7 Action 登记、P05/P11 页面、R-05 202 + `FLT_*` 码 |
| Manager | M-1～M-11，含 H-9 页面 ID 映射、H-10 ADR-0012 勘误注、A7 独立行、OQ 回写、T4 Lease AC 重编号 |
| PD 返工 | MKT-R1～R4、AUTO-R1～R4、RUN-R1～R5、FLT-R1～R5；本轮新增的 Action 改名 13 组 |

### 6.3 不宣称

- 不宣称"契约已修复/补丁已应用"：所有 `P-C*-*` 均未应用。
- 不宣称"SEC 已接受 C-5 / 已登记 Action"：SEC 注册表零改动，无会签产物。
- 不宣称"Human 已签批"：`design-review-decision-table.md` 签批栏仍为空；本文只引用 `adopted-decisions.md §7`。
- 不宣称"可冻结"：H-1～H-11 未在签批表落笔、SEC-1～SEC-8 未落、M-1～M-11 未回写、PD 未返工。

---

## 7. 是否可进入三轮回执

**可以进入"契约侧三轮回执"**，但**不可进入 Human 三评审点/冻结**。

| 判定 | 结论 | 条件 |
|---|---|---|
| 契约侧三轮回执 | ✅ **可以** | 只核 C-1～C-5 的 5 项 + 本文 §6.2 的 8 点差异项；不重做全量 8 点校验 |
| Human 三评审点 | ❌ **不可以** | FLT B7/B8/B5 未落、PD 未按新 Action 返工、SEC 未会签 |
| 设计基线冻结 | ❌ **不可以** | 签批栏为空、补丁未应用、SEC/Manager 回写未执行 |

**建议的三轮回执输入（只核 8 点差异）**：

1. C-1：P1/P3 中订阅停止是否只剩 `TERMINATION_REQUESTED` 一个出口。
2. C-2：`TaskRun.status` 是否无 `EXPIRED`，`ReviewGate.status` 是否有 `EXPIRED`。
3. C-3：P1/P2 是否统一"恢复不新增 attempt"，attempt 表是否有 `resume_count`。
4. C-4：S-A 是否全库无"90d 双信任窗口"，是否有 `ROTATING ≤7d` + `trustEpoch` + 两条失效路径。
5. C-5：canonical 计数 36+38=74（+1 条件）是否与 P5/SEC 清单一致；13 组改名/收敛是否落到 PD。
6. C-6/C-7：补丁号与矩阵行。
7. C-11：MKT-11→MKT-10 映射。
8. C-12/C-13：`STOPPED_UNEFFECTIVE` 与 P0 错误码。

---

## 8. NOT RUN（本文件）

- 未应用任何 `P-C*-*` 补丁到 P1/P2/P3/P5/S/P9/P8 本体；未改契约正文。
- 未改生产代码/Migration/SEC 注册表/PD/`docs/adr`/架构基线。
- 未建表/API/Action/事件/消费者；未登记任何 Action；未实现 CA/信任锚/ReviewGate/修订/终止链。
- 未跑 E1/E2/E3、压测、安全测试；未验证 7d/10s/30s/300s 等阈值的实际可行性。
- 未 commit/push；未伪造 Human/SEC/Manager 确认。
