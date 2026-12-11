# P11 池状态对排队项语义（FLT 定义，AUTO 执行）

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：**FLT**（语义定义，`execution_pool` 权威）+ **Architect**（契约落点）；**AUTO 执行**；Manager 记录 OQ
- 来源：`decisions/consolidated-summary.md` §4 N9、§3.11（G3）、§6 P11；`decisions/adopted-decisions.md` N9/G3；`decision-log.md` FLT-D1/D3/D5；`OQ-closure-and-parallel-plan.md` §5（OQ-A05）/§7（D1/D3）
- 修订对象：`scheduling-and-capacity.md` §3（入队规则）、§7（失败与告警表）；`execution-pool-and-dsh-registration.md` 生命周期句（由 P37-02 定稿，本文件只引用）
- 边界：**只写本文件**；不改代码/Migration/注册表/PD/`docs/adr`；不 commit/push；不伪造 FLT/Manager 确认。
- Hunk 所有权：`execution-pool` §3.2 已被 **P37-02** 占用（含池生命周期句）；`scheduling` §4.3 `dispatchDecision` 已被 **P38-02** 占用。本文件**只改** `scheduling` §3/§7（无其它补丁占用），**不重复打补丁**。

---

## 0. 一句话结论

池状态**只影响派发**，不影响运行中任务（已由 P37-02 的生命周期句定边界）。对**排队项**（`market_trigger_dispatch.status=QUEUED`）的语义按四态定义：`ACTIVE` 正常派发；**`PAUSED` 冻结排队（暂停 TTL 计时，有硬上限，超限明确 `REJECTED`）**；**`DRAINING` 立即拒绝排队项**（明确错误，不静默丢弃）；**`CLOSED` 立即拒绝排队项 + 上报告警**（运行中继续，绝不自动终止）。所有拒绝都带 `statusReason` 与审计，**禁止静默丢弃**（PR-29）。

---

## 1. 事实与权威

| # | 事实 | 位置 |
|---|---|---|
| F1 | 池生命周期：`ACTIVE → PAUSED（不新建，DRAIN 现有）→ DRAINING（拒绝新任务，等待运行中完成）→ CLOSED（不可恢复）` | `execution-pool-and-dsh-registration.md` §3.2 L67 |
| F2 | P37-02 已定稿"**池状态只影响派发，不终止运行中任务**" | `integration-of-f37-f38.md` P37-02 替换文本末条 |
| F3 | 订阅 `PAUSED` 已有语义：不再新建 Task；排队任务可 `DRAIN`（默认）或 `CANCEL_QUEUED` | `automation-subscription-contract.md` §4 L207 |
| F4 | 订阅 STOPPED/撤销 → 排队项 `CANCELLED`（派发层），运行中终止 | `scheduling-and-capacity.md` §7 L197；G3 |
| F5 | 无容量 → 排队 + 告警 + 超 TTL 拒绝，不静默丢弃 | PR-29；OQ-34（RESOLVED 排队+告警+TTL 拒绝） |
| F6 | FLT-D1：池定义/配置归 FLT，AUTO 只调度；FLT-D3：配置=平台运维，调度=AUTO 值班 | `decision-log.md` §K |
| F7 | N9 采纳：池状态对排队项影响 = **FLT 定义语义、AUTO 执行**；超 TTL 返回 `REJECTED` | `decisions/adopted-decisions.md` N9 |
| F8 | OQ-FLT-03 仍 OPEN（DRAINING 运行中语义）；R-11 建议"DRAINING：继续运行、不接新任务、可恢复"（Manager + AUTO） | `contract-rework/README.md` §8 R-11 |
| F9 | `dispatchDecision` v1.1 由 P38-02 定稿 | `integration-of-f37-f38.md` P38-02 |

---

## 2. 池状态语义（对排队项）

### 2.1 定义

| 池状态 | 含义 | 新派发 | **排队项（QUEUED）** | 运行中 | 恢复 |
|---|---|---|---|---|---|
| `ACTIVE` | 正常调度 | 允许 | 正常参与调度（有容量即派发） | 继续 | — |
| `PAUSED` | 人工/保护暂停；**可恢复** | 禁止 | **冻结**：保留 `QUEUED`，**暂停 TTL 计时**（记 `ttlPausedAt`）；不计入 no-capacity 拒绝；发告警 | 继续 | 恢复 `ACTIVE` 后继续计时/派发 |
| `DRAINING` | 排空：准备缩容/下线 | 禁止 | **立即 `REJECTED`**（`EVT_POOL_DRAINING`）；残留 payload 引用保留 30 天供重放 | 继续（等待自然完成） | 可恢复 `ACTIVE`（未派发的排队项需重新触发或重放） |
| `CLOSED` | 不可恢复关闭 | 禁止 | **立即 `REJECTED`**（`EVT_POOL_CLOSED`）；通知订阅 `owner` + 平台运维 | 继续（**不自动终止**；由人工/撤销链处置） | 不可恢复 |

**边界（写死）**
1. **池状态不是撤权**：`PAUSED/DRAINING/CLOSED` **不得** bump `revocationEpoch`、**不得**下发 `TERMINATION_REQUESTED`（与 M-07 区分；M-07 只由撤权/停用触发）。
2. **运行中任务不因池状态改变**：仅当资源被吊销/证明安全失败（P3）或订阅停用（D3）才终止。
3. **冻结有硬上限**：`PAUSED` 冻结累计超过 `maxPauseHoldMs`（默认 24h，可配 1h–7d）→ 排队项 `REJECTED`（`EVT_POOL_PAUSED_TIMEOUT`）+ 告警；**不无限期挂起**。
4. **过期不静默**：任何 `REJECTED` 必须写 `statusReason`、`rejectedAt`、`poolState`、`dispatchDecision` 摘要，并发告警。
5. **`SKIPPED` 与池状态无关**：`SKIPPED` 只用于输入缺失等**不可执行**原因（`SKIPPED_INPUT_MISSING`），不得表达池不可派发。

### 2.2 排队项状态取值（派发层）

`QUEUED | DISPATCHING | DISPATCHED | DUPLICATE | SKIPPED | REJECTED | CANCELLED`

- 池状态导致的终态只有 **`REJECTED`**（不是 `CANCELLED`）。
- `CANCELLED` 只由**取消排队**（人工/AUTO，G3）或**订阅停用**（F4）产生；与池状态无关。
- `AWAITING_REVIEW` 的运行**不在队列**（P1 §5.1：释放槽位 + ReviewHold），因此**不受池状态影响**；池关闭时它仍等待复核（除非订阅停止）。

### 2.3 资源层与池层的关系

| 场景 | 排队项处理 |
|---|---|
| 资源被池排除（标签变更/证明/健康） | 排队项**保持 `QUEUED`**；每次调度/重试**重新做候选判定**（`CAND_*`）；有其它候选即派发 |
| 池内**全部**资源不可用（无候选） | 保持 `QUEUED` 至 TTL → `REJECTED`（`EVT_NO_CAPACITY`/`EVT_QUEUE_TTL_EXCEEDED`）+ 告警 |
| 资源安全失败 | 该资源排除；排队项重选候选；**不因某资源失败而拒绝整个排队项** |
| 池容量满 | 保持 `QUEUED`（正常排队），不冻结计时 |

---

## 3. 执行逻辑（AUTO）

### 3.1 调度循环（伪代码，CAS 语义）

```text
每秒/事件驱动：
  1. SELECT 到期可调度的 QUEUED 项（按 priority, fire_at）FOR UPDATE SKIP LOCKED
  2. 对每项：
     a. 读池（及池成员派生候选）：
        - 池不存在/租户不匹配 → REJECTED(EVT_POOL_NOT_FOUND)，终态
        - 池 PAUSED → 若 ttlPausedAt IS NULL，置 ttlPausedAt=now(), 写 statusReason=POOL_PAUSED, 告警；
                       若 now()-ttlPausedAt > maxPauseHoldMs → REJECTED(EVT_POOL_PAUSED_TIMEOUT)
                       continue（不扣配额、不算 TTL 超时）
        - 池 DRAINING → REJECTED(EVT_POOL_DRAINING)；continue
        - 池 CLOSED   → REJECTED(EVT_POOL_CLOSED) + P1 告警；continue
        - 池 ACTIVE   → 若 ttlPausedAt 非空，清除并恢复 TTL 计时（有效 TTL = queueTtlMs + 冻结时长）
     b. 订阅状态：非 ACTIVE（STOPPED/EXPIRED/撤销）→ CANCELLED（F4）；PAUSED → 保持 QUEUED（DRAIN）
     c. 候选判定（C1–C9）→ 无候选：保持 QUEUED + 告警；有候选 → 评分 → 选中
     d. 配额/容量条件更新 → 建 Task/TaskRun（P1：正常 RUNNING，不因复核改状态）
     e. UPDATE status='DISPATCHING' WHERE dispatch_key=$1 AND status='QUEUED'（影响行数=0 → 跳过）
  3. TTL 扫描：ACTIVE 池下 now()-created_at > queueTtlMs（扣除冻结时长）→ REJECTED(EVT_QUEUE_TTL_EXCEEDED)
```

### 3.2 记录字段（`market_trigger_dispatch`）

| 字段 | 说明 |
|---|---|
| `status` / `status_reason` | 终态原因（`POOL_PAUSED_TIMEOUT`/`POOL_DRAINING`/`POOL_CLOSED`/`QUEUE_TTL`/`NO_CAPACITY`/`CANCELLED`/`INPUT_MISSING`） |
| `ttl_paused_at` | 冻结开始时间（`PAUSED` 时写；恢复/拒绝时清） |
| `paused_total_ms` | 累计冻结时长（可多次暂停/恢复） |
| `pool_state_at_decision` | `ACTIVE/PAUSED/DRAINING/CLOSED`（审计可复现） |
| `rejected_at` / `rejected_by` | 谁（system/actor）拒绝 |
| `dispatch_decision` | 追加 `poolState`/`poolStateReason`/`candidateSetDigest`（字段并入 P38-02 v1.1，**本文件不另打补丁**） |

### 3.3 告警

| 事件 | 级别 | 触发 |
|---|---|---|
| `EVT_POOL_PAUSED_TIMEOUT` | P2 | 冻结超 `maxPauseHoldMs` |
| `EVT_POOL_DRAINING` / `EVT_POOL_CLOSED` | P2 / P1 | 有排队项被拒 |
| `POOL_STATE_BLOCKING_BACKLOG` | P2 | 池非 `ACTIVE` 且该池排队数 > 阈值（建议 `0.5×maxQueueDepth`） |
| `POOL_PAUSED_LONG` | P3 | `PAUSED` 持续 > 4h |

---

## 4. 精确补丁

### P-PQ-01 `scheduling-and-capacity.md` §3 入队规则追加

**位置**：§3 `**入队规则**` 第 7 条之后（P-RG-05 已加第 6/7 条；**应用顺序：先 P-RG-05，再 P-PQ-01**）。

**原文（锚点，P-RG-05 之后的末行）**：

```text
7. **池状态对排队项**：`PAUSED`/`DRAINING`/`CLOSED` 的语义与 TTL 处理见 P11（`final-round/p11-pool-queue-semantics.md`）；本契约不重复定义。
```

**替换为**：

```text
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
```

### P-PQ-02 `scheduling-and-capacity.md` §7 失败与告警表追加

**位置**：§7 表（L185–L197）`订阅停止/撤销` 行之后。

**原文（锚点）**：

```text
| 订阅停止/撤销 | CANCELLED（排队）/ 终止（运行中） | `EVT_SUBSCRIPTION_STOPPED` | 是 |
```

**替换为**：

```text
| 订阅停止/撤销 | CANCELLED（排队）/ 终止（运行中） | `EVT_SUBSCRIPTION_STOPPED` | 是 |
| 池 `PAUSED` | 排队项冻结（暂停 TTL 计时）；超 `maxPauseHoldMs` → REJECTED | `POOL_STATE_BLOCKING_BACKLOG` / `EVT_POOL_PAUSED_TIMEOUT` | 是 |
| 池 `DRAINING` | 排队项 `REJECTED(EVT_POOL_DRAINING)`；运行中继续 | `EVT_POOL_DRAINING` | 是 |
| 池 `CLOSED` | 排队项 `REJECTED(EVT_POOL_CLOSED)`；运行中继续（不自动终止） | `EVT_POOL_CLOSED`（P1） | 是 |
| 池不存在/租户不匹配 | `REJECTED(EVT_POOL_NOT_FOUND)` | `EVT_POOL_NOT_FOUND` | 是 |
```

### P-PQ-03 `scheduling-and-capacity.md` §9 开放决策（OQ-FLT-03）

**位置**：§9 表（L212–L217）追加。

```text
| OQ-FLT-03 | 池状态对排队项语义（PAUSED/DRAINING/CLOSED） | **已按 N9 定稿**（本文 §3 / P11）；FLT 定义、AUTO 执行；DRAINING 下运行中继续、不接新任务、可恢复 | FLT + Architect（Manager 记录关闭） |
```

> 建议 Manager 关闭 OQ-FLT-03；本文件**不自行关闭**（`contract-rework/README.md` §5 规则：关闭由 Manager 记录）。

---

## 5. 与其它决策的收敛

| 决策 | 落点 | 一致 |
|---|---|---|
| N9（FLT 定义、AUTO 执行；超 TTL `REJECTED`） | 全文 | ✅ |
| G3（取消排队归 AUTO；重放保留 dispatchKey；每次重试重做候选） | §2.2/§2.3/§3.1 | ✅ |
| PR-29（不静默丢弃） | §2.1 边界 4、§3.2 | ✅ |
| FLT-D1/D3/D5（池归 FLT、配置运维/调度 AUTO、不物化） | §1/§3.1 | ✅ |
| P37-02（池状态只影响派发） | §2.1 边界 1/2 | ✅ |
| P1（复核不在队列/不占槽） | §2.2 | ✅ |
| F4/D3（订阅停用 → 排队 CANCELLED、运行中终止） | §3.1.b | ✅ |
| 容量口径（B4 `dispatchableNow`） | §2.3（候选/容量判定） | ✅（不重复定义） |

---

## 6. 验收（E2 级）

1. **PAUSED**：排队项保持 `QUEUED`、`ttlPausedAt` 写入、无 `REJECTED`；恢复后继续派发；冻结超上限 → `EVT_POOL_PAUSED_TIMEOUT`。
2. **DRAINING**：排队项立即 `REJECTED(EVT_POOL_DRAINING)`，payload 可重放；运行中任务**仍 RUNNING**。
3. **CLOSED**：排队项 `REJECTED` + P1 告警；运行中**不被终止**（无 `TERMINATION_REQUESTED`）；`revocationEpoch` 不变。
4. **不静默**：每条拒绝有 `status_reason`/`rejected_at`/`pool_state_at_decision`/审计。
5. **候选重算**：资源证明过期后，排队项改派到其它候选；池内无候选 → TTL 拒绝（不是立即拒绝）。
6. **CANCELLED 边界**：取消排队/订阅停用 → `CANCELLED`；池状态**绝不**产生 `CANCELLED`。
7. **复核不受影响**：池 `PAUSED/CLOSED` 时，`AWAITING_REVIEW` 的 gate 仍可被审批与恢复（恢复时门禁重新判定）。

> 全部 **NOT RUN**；需测试池/资源/可注入时钟；未修改契约本体。

---

## 7. 未决与 NOT RUN

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| P11-1 | `maxPauseHoldMs` 默认 24h | 24h（可配 1h–7d） | FLT + Architect（实测后调） |
| P11-2 | `PAUSED` 冻结期间是否计配额 | **不计**（未派发不扣配额） | FLT |
| P11-3 | `DRAINING` 是否允许恢复 | **允许**（R-11 建议） | FLT + Manager |
| P11-4 | 池 `CLOSED` 时运行中任务的处置入口 | 人工/订阅撤销链；不自动 | FLT + RUN |
| P11-5 | OQ-FLT-03 关闭 | 建议关闭 | FLT + Manager |

- **NOT RUN**：`scheduling-and-capacity.md` 本体已按 P-PQ-01～03 应用（2026-11-13，文本级，见 `../patch-application-2-report.md`）；`execution-pool` §4.4/§5/§8 由 B7/B8/P-AX 负责、本文件不改；未实现队列/池状态机；未改 PD 页（FLT 池页/AUTO 队列页需按本文回写文案）；未跑用例；未 commit/push；未伪造 FLT/Manager 确认。
