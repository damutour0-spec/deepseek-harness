# P2 订阅修订模型：活动修订 + 待审修订并存，与 dispatchKey 谱系口径

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 来源：`decisions/consolidated-summary.md` §3.9（E2）、N11；`decisions/adopted-decisions.md` E2/G3/N11；`decision-log.md` DD-24（CONFIRMED）；`grant-subscription-state-machine.md`（C1，`activation_state`）
- 修订对象：`automation-subscription-contract.md` §2 AS-INV-03、§3.1/§3.2/§3.4、§4 状态机、§10 A-04 与错误码
- 边界：**只写本文件**；不改生产代码/Migration/SEC 注册表/PD/`docs/adr`；不 commit/push；不伪造 Human 确认。
- Hunk 所有权：`automation-subscription-contract.md` 在 final-round 前无任何补丁；本文件与 P1（§2/§6/§10 错误码尾）**不重叠**（本文件只碰 AS-INV-03、§3.x、§4、§10 A-04 行）。

---

## 0. 一句话结论

"旧审批失效"改为**"待审修订的审批失效"**：编辑 ACTIVE 订阅**不停止活动修订**；生成待审修订（同一时刻 ≤1 个），活动修订继续派发与执行；待审修订**通过并激活（`activation_state=ACTIVE`）后原子切换**；驳回/过期/激活失败则**直接丢弃**，活动修订不受影响。`dispatchKey` **不含 revision**（`subscriptionId` 是跨 revision 稳定谱系），revision 作为**执行尝试的属性**记录，保证切换点不重复派发、重试/重放语义可解释。

---

## 1. 冲突原文（已核实）与目标语义

| 位置 | 原文 | 冲突 |
|---|---|---|
| `automation-subscription-contract.md` §2 AS-INV-03 L20 | `订阅参数（触发器/模板/池/配额/输出/复核）变更 → 新 revision 必须重新审批；旧审批失效` | 字面可读成"旧 revision 从此停跑/旧审批作废导致活动修订失效" |
| 同 §4 状态机 L193 | `PENDING_APPROVAL --> DRAFT: 撤回/参数变更(旧审批失效)` | 只覆盖"尚未激活"的路径，没有"ACTIVE 编辑"的边 |
| 同 §10 A-04 L286 | `PUT /automation-subscriptions/{id}` / `修改（生成新 revision，旧审批失效）` | 同上；未说明活动修订是否继续 |
| 同 §4 L190–192 | `DRAFT → PENDING_APPROVAL → ACTIVE: SEC 审批通过且 payloadHash 一致` | 与 C1 `activation_state`（审批通过 ≠ 生效）冲突，本文件一并收敛 |

**目标语义（E2 原文）**：编辑生成待审修订、活动修订照常运行；通过激活后原子切换、运行中任务不热切换；驳回/过期/激活失败直接丢弃；同一时刻最多一个待审修订；派发记录与 TaskRun 记录 `subscriptionRevision`。

**术语（本文件定义，后续统一）**：

| 术语 | 定义 |
|---|---|
| **活动修订** `activeRevisionNo` | 当前生效、供派发与执行解析使用的不可变修订 |
| **待审修订** `pendingRevisionNo` | 已提交审批、尚未生效的修订；同一时刻 ≤1 |
| **修订快照** `market_subscription_revision` | 不可变行（payloadHash 绑定）；新增 `revisionState` |
| **切换点** | 待审修订的回执 `ACTIVE` 落库、`status=ACTIVE` 且 `activeRevisionNo` 原子改为待审修订的那一次写入 |
| **谱系** `lineageId` | 跨修订不变的幂等/审计主线；一期 `= subscriptionId` |

---

## 2. 修订模型（数据与状态）

### 2.1 `market_subscription` 字段

| 字段 | 类型 | 语义 |
|---|---|---|
| `status` | enum | 不变：`DRAFT/PENDING_APPROVAL/ACTIVE/PAUSED/STOPPED/EXPIRED/REJECTED/SUPERSEDED` |
| `active_revision_no` | INT NULL | 生效修订；`DRAFT` 时为 NULL |
| `pending_revision_no` | INT NULL | 待审修订；唯一约束（见 2.4） |
| `activation_state` | enum | 由 `grant-subscription-state-machine.md` 定义：`N/A/ACTIVATION_PENDING/ACTIVE/ACTIVATION_FAILED/RECEIPT_LOST/PARAM_CHANGED` |
| `revision` | INT | 乐观并发/ETag，每次写 +1（切换点也 +1） |
| `effective_at` | TIMESTAMPTZ | 活动修订生效时间（切换时更新） |

> `status` **不新增**枚举值（避免改动已批准状态机与 PD 文案）；"有待审修订"用 `pending_revision_no IS NOT NULL` + 页面派生 `effectiveState`（C1）。

### 2.2 `market_subscription_revision` 字段

| 字段 | 语义 |
|---|---|
| `subscription_revision_id` | PK |
| `subscription_id` / `revision_no` | 唯一 |
| `payload_hash` / `payload` | 提交审批时的 canonical proposal 与 hash（不可变） |
| `approval_id` | 该修订的审批 |
| `revision_state` | **新增**：`DRAFT/PENDING_APPROVAL/APPROVED_PENDING_ACTIVATION/ACTIVE/REJECTED/EXPIRED/SUPERSEDED` |
| `created_by/created_at` | 修订作者与时间 |
| `activated_at` / `superseded_at` | 切换时间 |

### 2.3 允许的修订边（订阅）

```text
[DRAFT 或 PENDING_APPROVAL]（无活动修订）
  --edit--> 覆盖同一草稿 / 撤回 → 旧审批 INVALIDATED（既有行为，保留）

ACTIVE（activeRevisionNo=N，pending=NULL）
  --edit(PUT)--> ACTIVE（pendingRevisionNo=N+1；revision 行=PENDING_APPROVAL）
  --提交审批--> 审批待办（kind=market-automation-subscribe，payloadHash=修订 hash）
  --审批 APPROVED--> ACTIVE（activeRevisionNo 不变；revision 行=APPROVED_PENDING_ACTIVATION；activation_state=ACTIVATION_PENDING）
  --回执 ACTIVE--> **切换点**：activeRevisionNo←N+1；pending←NULL；revision 行=ACTIVE、旧行=SUPERSEDED；activation_state=ACTIVE；revision+1
  --审批 REJECTED / 超时 EXPIRED / 回执 FAILED / 载荷变化 INVALIDATED--> 丢弃待审修订（pending←NULL；revision 行=REJECTED/EXPIRED）
  --撤回--> 丢弃待审修订（revision 行=WITHDRAWN(内部)）

ACTIVE（pending≠NULL）
  --edit(PUT)--> 409 `SUB_PENDING_REVISION_EXISTS`（必须先撤回/等待，不合并两个待审修订）
  --stop/expire--> 活动修订 STOPPED/EXPIRED；待审修订一并丢弃（revision 行=EXPIRED），不再切换
```

### 2.4 唯一性与并发

1. `UNIQUE (subscription_id, revision_no)`（既有）。
2. **部分唯一索引**：`CREATE UNIQUE INDEX ... ON market_subscription (subscription_id) WHERE pending_revision_no IS NOT NULL` —— 保证"同一时刻最多一个待审修订"。
3. 编辑/提交/撤回/切换全部 CAS：`WHERE subscription_id=$1 AND revision=$2`（ETag），冲突 `409 SUB_REVISION_CONFLICT`。
4. 切换点必须**单语句原子**：

```sql
UPDATE market_subscription
   SET active_revision_no = $pending,
       pending_revision_no = NULL,
       activation_state = 'ACTIVE',
       effective_at = now(),
       revision = revision + 1,
       updated_at = now()
 WHERE subscription_id = $id
   AND pending_revision_no = $pending
   AND status = 'ACTIVE';
-- 影响行数 = 0 → 已被并发处理 → 409 SUB_REVISION_CONFLICT，且不得二次激活
```

5. 切换与派发并发：派发在**同一事务/同一快照**内读取 `active_revision_no` 与对应 `market_subscription_revision.payload`（见 §3.2），保证"记录的 revision = 实际使用的 payload"。

---

## 3. dispatchKey 谱系口径（N11）

### 3.1 三个键，职责分开

| 键 | 计算 | 作用域 | 是否含 revision | 作用 |
|---|---|---|---|---|
| `lineageId` | `= subscriptionId`（一期） | 订阅生命周期 | 否 | 审计/派生/重放主线；跨 revision 稳定 |
| `dispatchKey` | `digest({subscriptionId, triggerType, dedupKey, bucket})`（**与现行一致，不改算法**） | 一次触发事件 | **否** | 幂等去重：同一触发至多一次派发 |
| `attemptKey` | `digest({lineageId, dispatchKey, attemptNo, runKind})` | 一次执行尝试 | 否（revision 另记字段） | 执行尝试唯一；重试/重放各占一次 attempt |

- `bucket` 规则不变：SCHEDULE 用计划时间点（分钟）、API 用调用方 `idempotencyKey`、事件类用源事件 ID + 去重窗口。
- **结论**：`dispatchKey` 不含 `subscriptionRevision`，因此**切换点不会改变去重结果**——同一触发在切换窗口内仍只产生一条 `dispatchKey` 记录，不存在"两版各派一次"的重复派发。
- **attempt 与 resume 的边界（C-3）**：`attemptKey` 表示一次逻辑执行尝试（首次 `DISPATCH` / `RETRY` / `REPLAY`）；复核恢复是同一 attempt 的 **resume 段**，不新建 attempt、不改变 `attemptKey`，用 `market_dispatch_attempt.resume_count` 计数。

### 3.2 表结构建议（拆分"触发记录"与"执行尝试"）

```text
market_trigger_dispatch              -- 一次触发事件（保持不变，PK=dispatchKey）
  dispatch_key TEXT PK
  subscription_id TEXT NOT NULL
  trigger_type TEXT NOT NULL
  scheduled_at/fire_at TIMESTAMPTZ
  status TEXT NOT NULL              -- QUEUED|DISPATCHED|DUPLICATE|SKIPPED|REJECTED|CANCELLED
  task_id TEXT                      -- 首个成功尝试的 Task（便于查询；权威在 attempt 表）
  dispatch_decision JSONB
  created_at
  -- 不存 revision 作为权威（首派 revision 只作历史注记 subscription_revision_first）

market_dispatch_attempt              -- 新增：一次执行尝试
  attempt_key TEXT PK               -- digest(lineage, dispatchKey, attemptNo, runKind)
  dispatch_key TEXT NOT NULL REFERENCES market_trigger_dispatch(dispatch_key)
  lineage_id TEXT NOT NULL          -- = subscription_id
  attempt_no INT NOT NULL
  run_kind TEXT NOT NULL            -- DISPATCH|RETRY|REPLAY
  resume_count INT NOT NULL DEFAULT 0   -- 复核恢复次数；不改变 attempt_no（C-3）
  subscription_revision INT NOT NULL  -- **该尝试实际使用的活动修订**
  task_id TEXT
  run_id TEXT
  status TEXT NOT NULL              -- DISPATCHING|DISPATCHED|RUNNING|AWAITING_REVIEW|RESUMING|COMPLETED|FAILED|TERMINATED|TERMINATED_UNCERTAIN
  error_code TEXT
  created_at/updated_at
  UNIQUE (dispatch_key, attempt_no)

market_task_binding                  -- 投影（既有）
  task_id TEXT PK
  subscription_id TEXT
  subscription_revision INT NOT NULL  -- 与 attempt 一致（快照）
  ...
```

> 不把 `subscription_revision` 放进 `dispatchKey` 的原因：① 会破坏"至少一次投递、至多一次建 Task"的既有不变量；② E2 要求"同一时刻活动修订继续跑"，若键含 revision，切换瞬间同一触发会被判为两个不同事件而重复派发；③ G3 要求"重放保留原 dispatchKey"。

### 3.3 派发时的版本选择（切换点防重复）

```text
派发事务：
 1. SELECT active_revision_no, status FROM market_subscription WHERE subscription_id=$1 AND status='ACTIVE' FOR SHARE;
 2. SELECT payload FROM market_subscription_revision
      WHERE subscription_id=$1 AND revision_no=<上一步的 active_revision_no>;
 3. 用该 payload 的 poolSelector/dispatchPolicy/quotas/... 做候选与配额判定；
 4. INSERT market_trigger_dispatchON CONFLICT (dispatch_key) DO NOTHING；
 5. INSERT market_dispatch_attempt(attempt_no=1, subscription_revision=<active_revision_no>, run_kind='DISPATCH')；
 6. 创建 Task/TaskRun，写入 subscription_revision + dispatchKey + attemptNo（不可变）。
 7. 复核恢复：**不 INSERT** `market_dispatch_attempt`；只 UPDATE 同一 attempt 的 `resume_count+1`、`status=RESUMING`、Assignment/Lease 引用；`attempt_no`/`attempt_key` 不变（C-3）。
```

- 事务隔离建议 `READ COMMITTED` + 上述 `FOR SHARE`；切换语句与派发语句互不阻塞但保证读到**同一修订**。
- 若切换发生在第 1 步之后、第 6 步之前：第 2 步已固定 payload，故本次派发使用**旧**修订 —— 正确（"运行中/派发中任务不热切换"）。
- **禁止**在派发时读"最新 revision"或 `ORDER BY revision_no DESC`（会读到待审修订）。

### 3.4 重试 / 重放（对齐 G3）

| 场景 | `runKind` | `attemptNo` | 使用的 revision | dispatchKey |
|---|---|---|---|---|
| 首次派发 | `DISPATCH` | 1 | 活动修订（快照） | 新 key |
| 失败重试 | `RETRY` | +1 | **当前 ACTIVE 修订**（允许与首次不同） | 同 key |
| 死信重放 | `REPLAY` | +1 | **当前 ACTIVE 修订**（不得换版本到非 ACTIVE） | **同 key**（保留原 key/eventId） |
| 复核后恢复 | （不新增 attempt；同一 attempt 的 resume 段） | **不变**（`attemptNo` 不变；`resumeCount+1`） | **创建时绑定的修订**（不热切换） | 同 key |

- 每次 `RETRY`/`REPLAY` **必须重做候选判定**（`CAND_*`）与资源门禁，不得复用上次 `dispatchDecision`。
- `market_trigger_dispatch.status` 维持"触发事件级"语义（`DISPATCHED` 一旦有成功 attempt 即成立）；`CANCELLED` 仍是**派发层**状态（排队取消），与 `TaskRun` 终止链无关（C3）。

### 3.5 审计与可解释

- 每次切换写 `SUBSCRIPTION_REVISION_ACTIVATED`（`{subscriptionId, fromRevision, toRevision, approvalId, activatedAt}`）。
- 每次尝试写 `SUBSCRIPTION_DISPATCHED`（`{dispatchKey, attemptKey, revision, runKind, dispatchDecisionDigest}`）。
- 派发记录与 `TaskRun` 必须能回答"本次运行用的是哪一版"，且**历史不可改写**（`SUPERSEDED` 只是修订状态，不改写已有运行的 revision 字段）。

---

## 4. 精确补丁

### P-RV-01 `automation-subscription-contract.md` §2 AS-INV-03

**位置**：§2 表格 `AS-INV-03`（L20）。

**原文**：

```text
| AS-INV-03 | 订阅参数（触发器/模板/池/配额/输出/复核）变更 → 新 revision **必须重新审批**；旧审批失效 |
```

**替换为**：

```text
| AS-INV-03 | 订阅参数（触发器/模板/池/配额/输出/复核）变更 → 生成**待审修订**（新 `revision_no` + 新 `payloadHash`）并重新审批；**活动修订在待审修订激活前继续有效并继续派发**；**待审修订的审批**在修订被取代、撤回、过期或载荷变化时失效（不是"活动修订的旧审批失效"）；同一时刻最多一个待审修订；待审修订通过并 `activation_state=ACTIVE` 后原子切换，运行中任务不热切换 |
```

### P-RV-02 `automation-subscription-contract.md` §3.1 对象定义

**位置**：§3.1 JSON（L32–L101）。**最小改动**（避免整块重写）：在 `"revision": 1,` 之前插入字段。

**原文（锚点）**：

```json
  "idempotencyKey": "req-...",
  "revision": 1,
```

**替换为**：

```json
  "idempotencyKey": "req-...",
  "activeRevisionNo": 1,
  "pendingRevisionNo": null,
  "activation": { "state": "ACTIVE", "receiptId": "act_...", "activatedAt": "2026-11-11T06:05:00Z" },
  "revision": 1,
```

> 同步说明：`activation.state` 由 `grant-subscription-state-machine.md` 定义；本字段与 C1 一致，`effectiveState` 由服务端计算。

### P-RV-03 `automation-subscription-contract.md` §3.4 存储

**位置**：§3.4 `market_subscription` 与 `market_subscription_revision` 定义（L124–L160）。

**原文（锚点 1）**：

```text
  revision INT NOT NULL DEFAULT 1
  effective_at TIMESTAMPTZ
```

**替换为**：

```text
  revision INT NOT NULL DEFAULT 1
  active_revision_no INT
  pending_revision_no INT
  activation_state TEXT NOT NULL DEFAULT 'N/A'  -- N/A|ACTIVATION_PENDING|ACTIVE|ACTIVATION_FAILED|RECEIPT_LOST|PARAM_CHANGED
  effective_at TIMESTAMPTZ
  -- 约束：UNIQUE (subscription_id) WHERE pending_revision_no IS NOT NULL（同一时刻 ≤1 个待审修订）
```

**原文（锚点 2）**：

```text
  approval_id TEXT
  created_at
  UNIQUE (subscription_id, revision_no)
```

**替换为**：

```text
  approval_id TEXT
  revision_state TEXT NOT NULL   -- DRAFT|PENDING_APPROVAL|APPROVED_PENDING_ACTIVATION|ACTIVE|REJECTED|EXPIRED|SUPERSEDED
  activated_at TIMESTAMPTZ
  superseded_at TIMESTAMPTZ
  created_by TEXT
  created_at
  UNIQUE (subscription_id, revision_no)
```

### P-RV-04 `automation-subscription-contract.md` §4 状态机

**位置**：§4 mermaid（L187–L205）与说明（L207–L209）。

**原文（整块 mermaid）**：

```text
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PENDING_APPROVAL: 提交(market-automation-subscribe)
  PENDING_APPROVAL --> ACTIVE: SEC 审批通过且 payloadHash 一致
  PENDING_APPROVAL --> REJECTED: 驳回
  PENDING_APPROVAL --> DRAFT: 撤回/参数变更(旧审批失效)
  ACTIVE --> PAUSED: 手动暂停/容量保护
  PAUSED --> ACTIVE: 恢复(需重新校验审批与版本)
  ACTIVE --> STOPPED: 停用(立即终止运行中任务)
  PAUSED --> STOPPED: 停用
  ACTIVE --> EXPIRED: 订阅到期
  PAUSED --> EXPIRED: 到期
  ACTIVE --> SUPERSEDED: 新版本订阅生效
  STOPPED --> [*]
  EXPIRED --> [*]
  REJECTED --> [*]
  SUPERSEDED --> [*]
```

**替换为**：

```text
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

**说明（L207–L209）保留，并追加一条**：

```text
- **修订级状态与订阅级状态分离**：`market_subscription_revision.revision_state` 独立流转；订阅 `status=ACTIVE` 期间可能同时存在一个 `pendingRevisionNo`。页面用 `effectiveState`（服务端计算）展示"已生效版本 / 待审版本"，不得用 `status` 推断是否存在待审修订。
- **删除**任何"编辑 ACTIVE 订阅导致活动修订停跑/旧审批作废"的实现（与 E2 冲突）。
```

### P-RV-05 `automation-subscription-contract.md` §10 A-04

**位置**：§10 表格 `A-04` 行（L286）。

**原文**：

```text
| A-04 | `PUT /automation-subscriptions/{id}` | 修改（生成新 revision，旧审批失效） | `mkt.automation.manage` | CAS（`expectedRevision`） |
```

**替换为**：

```text
| A-04 | `PUT /automation-subscriptions/{id}` | 编辑：ACTIVE → **生成待审修订**（活动修订继续运行，返回 `202 {pendingRevisionNo, approvalId}`）；无活动修订 → 覆盖草稿（旧审批 INVALIDATED）；已有待审修订 → `409 SUB_PENDING_REVISION_EXISTS` | `mkt.automation.manage` | CAS（`expectedRevision`） |
| A-04a | `POST /automation-subscriptions/{id}/revisions/{revisionNo}/withdraw` | 撤回待审修订（活动修订不变） | `mkt.automation.manage` | 幂等 |
| A-04b | `GET /automation-subscriptions/{id}/revisions` | 修订历史（含 `revisionState`/`activationState`/`payloadHash`） | `mkt.automation.read` | 只读 |
```

### P-RV-06 错误码追加（§10 错误码表）

**位置**：§10 错误码表末行之后（与 P-RG-06 同一表尾，**应用顺序：先 P-RV-06 再 P-RG-06**，两段合并为一次替换）。

**原文（锚点）**：

```text
| `TERMINATION_IN_PROGRESS` | 409 | 已在终止流程 |
```

**替换为**：

```text
| `TERMINATION_IN_PROGRESS` | 409 | 已在终止流程 |
| `SUB_PENDING_REVISION_EXISTS` | 409 | 已存在待审修订（同一时刻最多一个）；需先撤回或等待结果 |
| `SUB_REVISION_CONFLICT` | 409 | 修订 CAS 冲突（`expectedRevision`/`pendingRevisionNo` 不符） |
| `SUB_REVISION_NOT_PENDING` | 409 | 目标修订不是待审状态（撤回/激活幂等冲突） |
| `SUB_REVISION_ACTIVATION_FAILED` | 409 | 待审修订回执失败，已丢弃；活动修订仍在运行 |
```

> 与 P-RG-06 的合并方式：P-RV-06 的 4 行在前、P-RG-06 的 6 行在后；两份文件不得各自声称"表尾唯一补丁"——应用时按本行合并。

---

## 5. 影响与回写清单

| 文件/产物 | 影响 | Owner |
|---|---|---|
| `grant-subscription-state-machine.md` §3.2 | 订阅状态机已给 `A-T3/A-T4`（activation_state）；本文件把"修订切换"挂到 `A-T4` 之后，需补一列 `pendingRevisionNo` 处理 | Architect（下一轮合并） |
| `usage-grant-contract.md` §4 L163/GR-INV-04 | Grant 侧注意：本决策只针对**订阅**修订；Grant 仍按"参数变化=新 Grant 或新 revision"（不引入待审并存） | Architect（本文件不改） |
| `scheduling-and-capacity.md` §3.3/§6.4 | `market_task_binding` 需要 `subscription_revision`；`dispatchDecision` v1.1 需带 `subscriptionRevision`（P38-02 已含 `capacityPolicyRevision`，追加字段） | Architect（P11/P38 合并时） |
| T4-MKT / T4-AUTO Task Order | 新增修订表字段、A-04a/b API、CAS 与切换事务；AC 增加"编辑不停跑/驳回丢弃/切换不重复派发" | Manager |
| PD（MKT-08/09/10、AUTO 子区） | 详情页需同时展示"已生效版本 / 待审版本（审批中）"；不得显示"编辑后旧版本失效" | MKT/AUTO PD |

---

## 6. 验收（E2 级）

1. **编辑不停跑**：ACTIVE 订阅编辑后，触发器仍按旧 revision 派发；`activeRevisionNo` 不变；`pendingRevisionNo` 有值。
2. **审批中不生效**：待审修订 `APPROVED` 但无回执 → `activation_state=ACTIVATION_PENDING`，派发仍用旧修订。
3. **原子切换**：回执 ACTIVE → `activeRevisionNo` 变为新值、`pending` 清空、旧修订 `SUPERSEDED`；后续派发用新修订；切换前已创建的运行仍记录旧 revision。
4. **驳回/过期/激活失败**：待审修订被丢弃，活动修订不受影响，派发继续；订阅不进入 DRAFT/STOPPED。
5. **最多一个待审**：第二次 PUT → `409 SUB_PENDING_REVISION_EXISTS`；撤回后可再提交。
6. **切换点不重复**：切换窗口内同一触发仍只产生 1 条 `dispatchKey`、1 个 Task；`attempt` 表 `UNIQUE(dispatch_key, attempt_no)` 不被破坏。
7. **重放语义**：死信重放保留原 `dispatchKey`、`attemptNo+1`、使用当前 ACTIVE revision；审计可解释。
8. **不可写历史**：已存在运行的 `subscription_revision` 不被任何后续切换改写。
9. **恢复不新增 attempt**：复核通过/跨资源恢复后 `attemptNo` 不变、`market_dispatch_attempt` 行数不变、`resumeCount+1`；`RETRY` 才 `attemptNo+1`。

> 全部 **NOT RUN**；需测试 DB + 可注入时钟；未执行任何契约本体修改。

---

## 7. 未决与 NOT RUN

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| E2-1 | 待审修订期间是否允许 `PAUSED` | 允许（暂停只停派发，待审修订不受影响；恢复后仍可切换） | Architect（默认允许，未决） |
| E2-2 | 待审修订的审批有效期 | 沿用 `approvals.expires_at`；建议 72h | SEC |
| E2-3 | `lineageId` 是否在二期跨订阅（同一业务线的订阅族） | 一期不引入；预留字段 | Human（二期） |

- **NOT RUN**：`automation-subscription-contract.md` 本体已按 P-RV-01～06 应用（2026-11-13，文本级，见 `../patch-application-2-report.md`）；未建表；未实现切换事务/CAS/修订 API；未跑用例；未 commit/push；未伪造 Human 确认。
