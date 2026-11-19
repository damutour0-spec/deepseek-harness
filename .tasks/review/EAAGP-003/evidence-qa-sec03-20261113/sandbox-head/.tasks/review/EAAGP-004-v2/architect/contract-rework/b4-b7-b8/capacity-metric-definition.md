# 容量指标定义（B4：资源 / 池 / 舰队三层，去重与不可相加）

- 文档状态：`proposed`（EAAGP-004-v2 B4 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（B4/B7/B8 契约轮）
- 主责：Architect Agent（指标定义 + 公式 + 口径）；流程负责人：Manager Agent
- 返工来源：`pd-flt/flt-rework-task.md` **B4**（真阻塞）、P0-3（容量口径 A）、P0-7（容量指标定义 → P01/P02/P04/P09）；`pd-flt/FLT-D1-D5-decision.md` §4；`joint-check-rework-task.md` P0-8/P0-10
- 上游语义：`d5-pool-candidate-contract.md` §5/§8、`flt-read-apis-r09-r21.md` §6/§11/§15.3、`scheduling-and-capacity.md` §4.2/§5.1
- 效力：**只定义指标口径与公式**；本轮不改 `scheduling-and-capacity.md`（精确补丁见 `integration-of-f37-f38.md` P38-03/P38-04）、不改 PD 文件、不写代码/Migration。
- **未决策不冒充**：本文所有阈值均为**建议值**（未实测）；标记 `[需拍板]` 的项由 Human/SEC/Manager 决定。

---

## 0. 一句话结论

截图 20「运行中 24 > 成员可供 12」**不是数据 bug，是口径混用**：`24` 是**跨池/跨会话的运行总数**，`12` 是**单池成员理论槽位扣减后的展示值**，两者不同层、不同分母；三层指标必须**分层计算、分层展示、禁止跨层或跨池相加**。池页主数字改为 `dispatchableNow`，「成员可供并发」降级为「成员理论槽位（共享）」。

---

## 1. 分层原则（先定层，再定数）

| # | 层 | 回答的问题 | 是否可相加 | 权威 |
|---|---|---|---|---|
| L1 | **资源（resource）** | 这一台 DSH 现在还剩几个**真实可用**槽位？ | 同层内可加（去重后） | FLT 资源表 + 中心运行计数 |
| L2 | **池（pool）** | 这个池**现在还能派发几个任务**？ | **跨池不可相加** | FLT 池配置 + L1 派生 |
| L3 | **舰队（fleet，去重）** | 本租户**全部资源**合计还有多少真实槽位、多少排队的任务？ | 只在 L3 内部去重后相加 | L1 按 `resourceId` 去重 |

**三条硬规则（不变量，建议并入契约 §2）**

1. **`EP-INV-13`（新增，容量分层）**：资源槽位是**全局共享**的；同一资源被多个池引用时，其槽位只计一次。池容量是**池逻辑上限/展示口径**，不是资源容量总和。
2. **`EP-INV-14`（新增，跨池不可相加）**：任何页面/API/报表**不得**把多个池的「可供并发」「容量」相加得出"全局可用"；全局数字只能由 L3 去重后计算。
3. **`EP-INV-15`（新增，UNKNOWN≠0）**：容量/心跳/证明缺失时返回 `null` + `UNKNOWN` + 原因码，**不得填 0**，也不得默认"满容量可用"。

> `EP-INV-13/14/15` 与 `d5-pool-candidate-contract.md` §2 的 `EP-INV-08～12` 编号连续；正式并入 `execution-pool-and-dsh-registration.md` §2 的补丁见 `integration-of-f37-f38.md` **P37-01**（本文不重复打补丁）。

---

## 2. L1 资源层指标

### 2.1 定义与公式

| 指标 | 定义 | 公式/取值 | 单位 |
|---|---|---|---|
| `slots` | 该资源声明的**并发上限**（注册/复证声明，心跳交叉校验） | `flt_dsh_resource.capacity.maxConcurrentRuns`；缺失 → `UNKNOWN`（不参与派发） | 个 |
| `activeRunsGlobal` | 该资源上**所有**运行中的并发总数（**中心计数**，**含 Event + Session**，不按池拆分） | 中心侧按 `resourceId` 聚合的运行事实：`TaskRun ∈ {DISPATCHING, RUNNING, TERMINATING}` **+** `Session ∈ {ACTIVE, TERMINATION_REQUESTED, TERMINATING}`；`AWAITING_REVIEW` **不计**（复核通过前不占执行槽位，OQ-33） | 个 |
| `sessionReserved` | 该资源上**尚未被会话占用**的会话预留槽位（remaining reservation，**不是**总预留） | 若来源是"总预留"：`sessionReserved = max(0, sessionReservedTotal - sessionActive)`；资源未声明 → 用**保守默认** `ceil(slots × defaultSessionReserveRatio)`，`reservedSource=DEFAULT_CONSERVATIVE`（见 §6.3） | 个 |
| `freeGlobal` | 该资源当前**真实可用**槽位（Event+Session 共享） | **`freeGlobal = max(0, slots - activeRunsGlobal - sessionReserved)`** | 个 |
| `freeGlobal⁺` | 用于**派发**的可用槽位（在 `freeGlobal` 上叠加"可接单"判定） | 若 C2 `REGISTRATION` / C6 `HEALTH` / C7 `ASSIGNMENT_READY` 任一不通过 → `0`；否则 `= freeGlobal` | 个 |

**为什么要有 `freeGlobal⁺`**：`dispatchableNow` 的字面公式是 `Σ_member freeGlobal × (1-headroom)`；若把"已暂停/不可达/Assignment 未 ready"的成员也算进去，会**高估**可派发（页面显示"可派发 3"但实际派发失败）。`freeGlobal⁺` 是**同一口径下的 fail-closed 收敛**（只降不升），不改变 B4 指定公式的形式。

**为什么要减 `sessionReserved`**：`activeRunsGlobal` 已包含**正在运行的会话**；再减"预留"看似重复，因此本文把 `sessionReserved` 定义为**未使用的预留**（remaining），使 `slots - used - unusedReserved = 可自由分配` 恒成立。若实现只有"总预留"，必须先减 `sessionActive` 再代入（否则**双重扣减**，会把可用槽位算少 1～N 个）。

### 2.2 数据源、新鲜度、失败语义

| 数据 | 权威来源 | 更新方式 | 新鲜度 | 缺失/过期处理 |
|---|---|---|---|---|
| `slots` | `flt_dsh_resource.capacity`（注册/复证写入） | 事件驱动 | 与资源 `revision` 同步；心跳交叉校验 | 缺失 → `UNKNOWN`；**该资源不参与派发**（`CAND_CAPACITY_FULL`→改判 `CAND_UNKNOWN`，见 §5）；页面显示"未上报容量" |
| `activeRunsGlobal` | **中心计数**（RUN 域运行事实 + Session 投影） | 派发/开始/结束**同事务**递增/递减 | `asOf` ≤ 90s（2× 心跳窗口）；否则 `STALE` | 计数滞后 → 页面标 `STALE`，**调度时点必须重算**，不得用缓存快照 |
| `sessionReserved` | 资源容量声明 / 池策略分摊 / 保守默认 | 配置变更（审计） | 随配置 revision | 见 §6.3；**禁止静默默认 0** |
| 节点自报容量（心跳 `capacity.activeRuns`） | **仅交叉校验** | 心跳 15s | ≤45s | 与中心计数差异 >1 槽位且持续 >3 个心跳 → 告警 `CAPACITY_COUNTER_DRIFT`，**以中心为准** |

> 依据：`execution-pool-and-dsh-registration.md` §5（"以中心侧计数收敛"）、`flt-read-apis-r09-r21.md` §15.1 规则 4。

---

## 3. L2 池层指标

### 3.1 定义与公式

| 指标 | 定义 | 公式 | 用途 |
|---|---|---|---|
| `memberCount` | 池当前**成员**数（`member=true`，**派生不物化**） | `count{ r : member(r,pool)=true }`（`member` 定义见 `d5-pool-candidate-contract.md` §3，C1–C6 全部通过） | 池页"成员"列；**不是**可调度数 |
| `eligibleCount` | 成员中**当前可调度**数（`eligible=true`，C1–C9 全部通过） | `count{ r : eligible(r,pool)=true }` | 候选页/AUTO；**不是**槽位数 |
| `memberSlotsTheoretical` | 成员槽位**理论合计**（**共享/理论**，必须标注） | `Σ_{member} slots`（**不乘** `headroom`，**不扣**运行） | 仅作"规模/理论上限"展示；**不得作为闸门或派发依据** |
| `poolRunning` | 本池**已派发**并占用槽位的运行数 | 中心按 `pool_id` 计数：`TaskRun ∈ {DISPATCHING, RUNNING, TERMINATING}`；不含 Session 线（Session 计在 L1） | 池逻辑上限已用量 |
| `poolLogicalMax` | 池逻辑上限 | `flt_pool.capacity.maxConcurrentRuns`（**不是** Σ 资源槽位） | 池级闸门 |
| `dispatchableNow` | 本池**当前**可新派发的最大数量（快照，**非预留**） | **`dispatchableNow = min(poolLogicalMax - poolRunning, Σ_{m ∈ members⁺} freeGlobal⁺_m × (1 - headroom))`**，结果 `max(0, …)` | 池页**主数字**；AUTO 决策输入 |
| `queueDepth` | 本池排队中的派发请求数 | `market_trigger_dispatch WHERE pool_id=? AND status='QUEUED'` | 排队压力/告警；**不是容量** |
| `reservedForSession` | 池级会话预留（配置值，与 L1 的 `sessionReserved` 不同层） | `flt_pool.capacity.reservedForSession` | 配置展示/校验；**不得**与 L1 `sessionReserved` 相加 |

**公式精确定义**

```text
members⁺      = { m ∈ members : m.member = true 且 C2/C6/C7 通过 }       // 可接单成员
freeGlobal_m  = max(0, slots_m - activeRunsGlobal_m - sessionReserved_m)
freeGlobal⁺_m = (m ∈ members⁺) ? freeGlobal_m : 0
headroom      = flt_pool.capacity.headroomRatio ∈ [0, 1)                  // 规划安全余量（软）
poolLogicalMax= flt_pool.capacity.maxConcurrentRuns                       // 逻辑上限（硬）

dispatchableNow
  = floor( max(0, min( poolLogicalMax - poolRunning ,
                       Σ_{m ∈ members⁺} freeGlobal⁺_m × (1 - headroom) ) ) )
```

**规则**

1. **两闸取小**：池逻辑上限闸门与资源真实槽位闸门**同时**生效，取小值；任一为负 → 0。
2. **`headroom` 只乘一次**：B4 禁止再把 `headroom` 乘到 `memberSlotsTheoretical` 上做第二个"池容量"数（旧 §5.1 的 `Σ slots × (1-headroom)` 口径**作废**，见 `integration-of-f37-f38.md` P38-03）。
3. **`dispatchableNow` 是快照不是配额**：它表示"此刻若派发一个任务，大概率能成功"，**不预留**槽位；并发派发必须逐资源做 CAS/条件更新（`scheduling-and-capacity.md` §6）。
4. **展示取整用 `floor`**：不得 `ceil`、不得四舍五入；内部评分用未取整小数。
5. **`dispatchableNow` 与 `queueDepth` 分开**：排队存在不代表容量为负；容量满也不代表必须拒绝（可能排队，OQ-34）。

### 3.2 与 `d5-pool-candidate-contract.md` §8 字段的对照（消除旧字段歧义）

| D5 旧字段（§8） | 本文口径 | 处置 |
|---|---|---|
| `pool.load.activeRuns` | `poolRunning` | 保留，语义收敛为"本池派发数"（≠ 资源全局） |
| `pool.memberAvailableConcurrency` | 旧定义 `Σ eligible members max(0, maxConcurrent - globalActive)` | **降级**为 `memberSlotsTheoretical`（理论/共享）或 `memberFreeSlots`（Σ freeGlobal，仍为共享）；**不再称"可供并发"主数字** |
| `pool.capacity.maxConcurrentRuns` | `poolLogicalMax` | 保留，明确"逻辑上限，不是资源总和" |
| `fleet.globalActiveRuns` / `fleet.availableConcurrency` | L3 去重 | 保留，见 §4 |

> `d5-pool-candidate-contract.md` §8 与 `flt-read-apis-r09-r21.md` §15.3 仍需按本文改写字段（补丁见 `integration-of-f37-f38.md` §5「B4 输入」清单）；本文不直接改这两份文件。

---

## 4. L3 舰队层指标（去重）

| 指标 | 定义 | 公式 | 去重键 |
|---|---|---|---|
| `fleetSlots` | 本租户**全部资源**槽位合计 | `Σ_{distinct r} slots_r` | `resourceId` |
| `fleetRunning` | 本租户**全部运行**并发合计 | `Σ_{distinct r} activeRunsGlobal_r` | `resourceId` |
| `fleetFree` | 本租户**真实可用**槽位合计 | `Σ_{distinct r} freeGlobal_r` | `resourceId` |
| `fleetSessionReserved` | 会话预留合计（remaining） | `Σ_{distinct r} sessionReserved_r` | `resourceId` |
| `pools[].queueDepth` | **逐池**排队数 | 按池分别返回；**不提供 `fleetQueueDepth`** | `poolId` |

**规则**

1. **只去重一次**：`fleetSuperSet = 所有池成员的并集` 不是资源全集；舰队容量必须按**资源全集**（本租户 `flt_dsh_resource`，含未入池资源）计算，否则漏计未分配资源。
2. **不提供"全池相加"字段**：任何 `sum(pool.*)` 的字段都视为**契约违规**；如确需"排队压力"总览，只允许 `max(pool.queueDepth)`（命名 `queueDepthMax`）并注明"取最大值，不是合计"。
3. **租户作用域**：L3 只在本租户内聚合；跨租户不聚合、不比较、不返回。
4. **`fleetFree` 不等于可用配额**：仍受订阅 `quotas`、池逻辑上限、`headroom`、健康/接单条件约束（`scheduling-and-capacity.md` §3/§5）。

**工作示例（去重与不可相加）**

```text
资源：R1 slots=4 active=1 reserved=0 → free=3
      R2 slots=4 active=4 reserved=0 → free=0
      R3 slots=8 active=2 reserved=2 → free=4

池 A：members={R1,R2}, poolLogicalMax=8, poolRunning=6, headroom=0.2
  Σ freeGlobal⁺ = 3+0 = 3 → 3×0.8 = 2.4
  dispatchableNow = floor(min(8-6=2, 2.4)) = 2

池 B：members={R1,R3}, poolLogicalMax=6, poolRunning=2, headroom=0.2
  Σ freeGlobal⁺ = 3+4 = 7 → 7×0.8 = 5.6
  dispatchableNow = floor(min(6-2=4, 5.6)) = 4

❌ 错误：A+B = 6（跨池相加；且 A、B 共享 R1，重复计入 R1 的 3 个槽位）
✅ 正确：fleetFree = 3+0+4 = 7；fleetRunning = 1+4+2 = 7；
         fleetSlots = 4+4+8 = 16；pools[].queueDepth = [A:3, B:1]（不合计）
   且 A/B 的可派发受"共享槽位随时被对方占用"影响 → dispatchableNow 仍是快照。
```

---

## 5. 与 `scheduling-and-capacity.md` §5 的对齐（逐行映射）

本文**取代** `scheduling-and-capacity.md` §5.1 的旧口径行；下表是"旧行 → 新口径"的精确对照，供 P38-03 应用后核对（**本文不改原文件**）。

| §5.1 旧行 | 本文对应 | 差异 |
|---|---|---|
| `资源槽位 = 每资源 maxConcurrentRuns` | L1 `slots` | 新增"缺失 → UNKNOWN 不派发" |
| `池容量 = Σ 池成员资源槽位 × (1 - headroomRatio)` | **作废**；改为 `poolLogicalMax`（配置）+ `dispatchableNow`（派生） | 旧行把"共享槽位"当"池独占容量"，是 B4 根因 |
| `Session 预留 = capacity.reservedForSession` | 拆为 L1 `sessionReserved`（remaining，扣减用）+ L2 `reservedForSession`（配置展示） | 旧行未定义扣减方式与 double-count 风险 |
| `训练/维护预留 = 资源维护窗口扣减` | 并入 L1 `sessionReserved` 同类"预留"概念，**同一资源的多类预留求和后扣减一次** | 旧行未给公式 |
| `配额 = 订阅 quotas.maxConcurrent/maxRuns/period` | 本文不定义；在 `dispatchableNow` **之外**再取小（订阅闸门） | 保持 §3/§5 既有语义 |
| `实际可用 = min(池容量-运行中, 资源槽位-运行中, 配额剩余)` | `dispatchableNow`（池闸门 + 资源闸门）+ 订阅配额闸门（第三道） | 三道闸门顺序：池逻辑 ≥ 资源真实 ≥ 订阅配额 |
| §5.2 `容量利用率告警 >80%` | 保留，但**明确是池逻辑上限利用率** `poolRunning / poolLogicalMax`；资源级另设 `activeRunsGlobal / slots` | 旧行未区分两层，导致"池利用率 80%"被误读为"全局快满" |

**必须与 §5.1 同时写入的限定句**（逐字，P38-03 采用）：

> 池容量只是该池的**逻辑上限/展示口径**；资源槽位是全局共享的，同一资源被多个池引用时不得重复计入全局可用容量；调度扣减以 `resource.globalActiveRuns`（经 `sessionReserved` 修正）为准；池页「成员可供并发」不得跨池相加，也不得当作全局容量。

---

## 6. 数据源、新鲜度与失败语义（汇总）

### 6.1 新鲜度分级

| 级别 | 判定 | 页面 | 调度 |
|---|---|---|---|
| `FRESH` | `asOf` ≤ 45s（3× 心跳） | 正常显示 | 可用（仍在决策时重算） |
| `STALE` | `45s < asOf ≤ 90s` | 标 `STALE` + 时间 | 不直接使用，必须重算；重算失败 → 排队+告警 |
| `EXPIRED` | `asOf > 90s`（2× 心跳窗口） | 标 `数据已过期`，**不显示为 0** | 视为 `UNKNOWN`，候选排除（`CAND_UNKNOWN`） |
| `UNKNOWN` | 字段缺失/上游不可用 | 显示 `UNKNOWN` + 原因 | 排除；**不得填 0 后照常派发** |

### 6.2 空/异常语义

- 空舰队：`200` + 全 0 + `registeredCount=0`（**不 404**，`flt-read-apis-r09-r21.md` §11）。
- 单资源不可达：`freeGlobal` 仍按公式给出（可观测），但 `freeGlobal⁺=0`，原因 `CAND_HEARTBEAT_STALE`；**不得**把"不可达"显示成"0 槽位/满负荷"。
- 读模型不可用：`503 FLT_READ_MODEL_UNAVAILABLE`（不得返回 0）。
- 计数漂移：`CAPACITY_COUNTER_DRIFT` 告警，中心计数权威，节点自报只做交叉校验。

### 6.3 默认值与参数（建议值，未实测；标 `[需拍板]`）

| 参数 | 建议默认 | 取值范围 | 说明 | 决策人 |
|---|---|---|---|---|
| `defaultSessionReserveRatio` | `0.25` | (0, 0.5] | 资源未声明会话预留时的**保守默认**（`reservedSource=DEFAULT_CONSERVATIVE`） | **Human + Architect `[需拍板]`** |
| `headroomRatio` | 池配置，建议 `0.2` | `[0, 0.9]` | 规划安全余量（软），只乘一次 | 平台运维（配置）+ Architect |
| `heartbeatInterval` | `15s` | 5–60s | 心跳 | Architect + SEC（OQ-FLT-05） |
| `staleThreshold` | `90s` | 2× 心跳 | L1/L3 `asOf` 过期阈值 | 同上 |
| `counterDriftTolerance` | `1` 槽位 / 3 心跳 | — | 漂移告警 | FLT |

- 所有参数**配置化**（配置文件/配置表，非代码常量），变更写审计（`CAPACITY_POLICY_UPDATED`），并把 `capacityPolicyRevision` 带进 `dispatchDecision`（P38-02 已含 `policy` 版本字段）。
- 参数变更**不回溯**已派发任务；只影响后续决策。

---

## 7. 展示规则（给 FLT PD 的回写要求）

1. **池页主数字 = `dispatchableNow`**（文案："现在最多可派发 N 个"），并给出 `asOf`。
2. **`memberSlotsTheoretical` 必须带前缀/后缀**：「成员理论槽位（共享）」，并在同卡内固定提示「跨池不可相加；资源槽位全局扣减」。
3. **禁止**出现「成员可供并发」作为主数字；如保留该词，只能作为 `dispatchNow` 的别名且必须与本文公式一致。
4. **池列表（P01）**：列显示 `dispatchableNow / poolLogicalMax`、`queueDepth`、`memberCount/eligibleCount`；**不得**显示 `Σ slots` 作为容量条分母之外的主数字。
5. **健康页（P09）**：显示 L3 去重摘要（`fleetSlots/fleetRunning/fleetFree`）+ 逐池 `queueDepth` 列表；**不得**显示"全池容量合计"。
6. **能力/资源详情（P06/P10）**：资源级显示 `slots/activeRunsGlobal/sessionReserved/freeGlobal` 四项**同时**展示（否则无法解释差值）；`UNKNOWN` 用 `—` + 原因，不用 `0`。
7. **错误/空/STALE**：`STALE` 必须带时间戳；`503` 显示"容量数据不可用"，不显示 0。

> 与 `pd-flt/flt-rework-task.md` P0-3（容量口径 A）一致：池页主数字改 `dispatchableNow`，P09 增加去重全局容量摘要（MVP）。

---

## 8. API 字段映射（供实现核对；端点定义见 `flt-read-apis-r09-r21.md`）

| API | 字段 | 本文指标 |
|---|---|---|
| `GET /market/pools/{poolId}`（R-13） | `capacity.maxConcurrentRuns` / `load.activeRuns` / `load.queueDepth` / `members.total` / `members.eligible` / `members.memberAvailableConcurrency` | `poolLogicalMax` / `poolRunning` / `queueDepth` / `memberCount` / `eligibleCount` / **改名为 `members.dispatchableNow` + `members.memberSlotsTheoretical`** |
| `GET /market/pools/{poolId}/capacity`（S-04） | `maxConcurrentRuns/activeRuns/queueDepth/reservedForSession/memberAvailableConcurrency/resources[]` | 同上；`resources[].availableSlots` 必须 = L1 `freeGlobal`（不是 `slots-active`） |
| `GET /market/pools/{poolId}/candidates`（R-14） | `capacity.{maxConcurrentRuns,globalActiveRuns,availableSlots,poolActiveRuns}` | L1 四项；`availableSlots` = `freeGlobal`（含 `sessionReserved` 扣减） |
| `GET /market/fleet/health`（R-18） | `pools[].capacity.*`、`summary.*` | L2 逐池 + L3 去重摘要；**新增 `fleet` 对象**（`slots/running/free/sessionReserved`），不提供合计池容量 |
| `dispatchDecision` v1.1（P38-02） | `capacitySnapshot.pool.{maxConcurrentRuns,activeRuns,queueDepth,dispatchableNow}`、`considered[].{globalActiveRuns,resourceMaxConcurrent}` | L2 + L1；`dispatchableNow` 取代 `memberAvailableConcurrency` |

---

## 9. 告警阈值（分层，互不推断）

| 告警 | 阈值（建议） | 层 | 禁止用法 |
|---|---|---|---|
| 池逻辑利用率高 | `poolRunning / poolLogicalMax > 0.8` 持续 5min | L2 | **不得**用它推断全局容量 |
| 资源槽位将满 | `freeGlobal = 0` 且 `member=true` 的资源数 ≥ 阈值 | L1 | — |
| 队列积压 | `queueDepth > 0.8 × maxQueueDepth`（池级） | L2 | 不得跨池求和 |
| 计数漂移 | 中心 vs 心跳差 >1 槽位持续 3 心跳 | L1 | — |
| 舰队可用性低 | `fleetFree / fleetSlots < 0.1` 持续 10min | L3 | 只在 L3，不映射回池 |
| 无容量拒绝率 | 订阅级 `>5%` 持续 10min（沿用 §5.2） | 订阅 | — |

---

## 10. 验收（E2 API 级，不依赖截图）

1. **L1 恒等式**：任意资源快照满足 `freeGlobal = max(0, slots - activeRunsGlobal - sessionReserved)`；构造 `active+reserved > slots` 用例 → `freeGlobal=0` 且不出现负数。
2. **double-count 用例**：`sessionReservedTotal=4, sessionActive=3` → 扣减 1（不是 4）。
3. **L2 双闸**：构造 `poolLogicalMax=2, poolRunning=1, Σ freeGlobal⁺=10` → `dispatchableNow=1`；构造 `Σ freeGlobal⁺=1, headroom=0.2` → `dispatchableNow=0`（floor）。
4. **跨池去重**：两池共享 1 个资源，`fleetFree` 只计一次；`GET /fleet/health` 不返回任何"池容量合计"字段。
5. **UNKNOWN≠0**：资源缺 `capacity` → 候选 `CAND_UNKNOWN`、列表 `capacity=null`、页面 `—`。
6. **STALE**：冻结计数 100s → `asOf` 过期、页面标 `STALE`、调度重算/排队。
7. **fail-closed**：读模型 503 → 不派发、不显示 0、告警。

> 以上为**待执行**用例（`NOT RUN`）；执行需真实/测试 FLT 服务与可注入时钟。

---

## 11. 残余决策（需 Human/SEC/Manager）

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| C-1 | `defaultSessionReserveRatio=0.25` 是否作为缺省 | 采纳；可配置 | Human + Architect `[需拍板]` |
| C-2 | `headroomRatio` 与 `sessionReserved` 同时生效是否接受（更保守） | 接受（fail-closed）；监控误杀 | Human + Manager |
| C-3 | 健康页是否加"全局容量摘要"（P0-3 选项 A） | 加（MVP，仅聚合不改页面结构） | Human |
| C-4 | `dispatchableNow` 是否允许 `0` 时仍排队 | 允许（排队 + TTL，OQ-34 已定） | Manager（已定，记录用） |
| C-5 | 资源级 `reservedForSession` 来源（资源配置 vs 池分摊） | 资源配置优先，池分摊仅作缺省 | SEC + Architect |
| C-6 | 阈值最终值（心跳/STALE/告警） | 先按本文件，实测后调 | Architect + SEC（OQ-FLT-05 关闭条件） |

---

## 12. 与其它交付的边界（避免重复定义）

| 主题 | 本文 | 其它文档 |
|---|---|---|
| `dispatchDecision` 结构与 `dispatchableNow` 字段 | 定义指标语义 | 结构补丁在 `integration-of-f37-f38.md` P38-02 |
| §5.1 容量表与限定句替换 | 提供口径与逐行对照 | 精确补丁在 P38-03 |
| `member/eligible/CAND_*` | 引用 | `d5-pool-candidate-contract.md` |
| 证明过期对容量的影响（过期的资源不再贡献 `freeGlobal⁺`） | 仅给 `freeGlobal⁺` 规则 | 语义在 `attestation-expiry-semantics.md` |
| 池状态对 `dispatchableNow` 的影响 | 只写 `CLOSED/DRAINING/PAUSED` 时 `dispatchableNow=0`（快照） | 状态机语义待 B5/P0-4 收口（重要项，非本轮阻塞） |

---

## 13. NOT RUN / 未执行

- 未修改 `scheduling-and-capacity.md`、`d5-pool-candidate-contract.md`、`flt-read-apis-r09-r21.md`、PD 文件、生产代码、Migration。
- 未实现任何计数/聚合/派生/SQL；未创建表或索引；未跑容量压测/E2/E3。
- 所有阈值均为**建议值**；`[需拍板]` 项**未获 Human 确认**。
- 未 commit / push；未伪造 Human 确认或已实测结论。
