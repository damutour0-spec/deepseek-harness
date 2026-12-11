# AUTO 模块页面清单与信息架构（返工版 v3）

- 文档状态：`draft-for-human-review`（按四方调和采纳决策返工；**待 Human 签批 / 基线冻结**）
- 模块：T4-AUTO（调度器 / 派发队列 / 调度器健康 / G3 操作入口）
- 返工依据：[adopted-decisions.md](../decisions/adopted-decisions.md)（A2 / A4 / A6 / G1 / G2 / G3 / G6）、[design-review-decision-table.md](../design-review-decision-table.md)、[pd-auto-design-review-v2.md](./pd-auto-design-review-v2.md)
- 相邻设计包：[pd-mkt](../pd-mkt/README.md)（MKT-09/10/11 订阅）、[pd-flt](../pd-flt/README.md)（FLT-P01/P02 池）、[pd-run](../pd-run/README.md)（RUN-01～04 运行/复核）
- 上游契约：[automation-subscription-contract.md](../architect/automation-subscription-contract.md)、[scheduling-and-capacity.md](../architect/scheduling-and-capacity.md)、[immediate-termination.md](../architect/immediate-termination.md)、[joint-check-sec-flt.md](../architect/joint-check-sec-flt.md)（`CAND_*` 候选原因码）
- 原型：[prototype/auto-console.html](./prototype/auto-console.html)；截图：[07-screenshot-evidence.md](./07-screenshot-evidence.md)

> 本文件只做产品与 UI/UX 设计，不写生产代码、不定义最终 API。所有 API/Action 为**建议映射**，Action 以 SEC 注册表为准。

## 1. 返工结论：AUTO 只保留什么

四方调和采纳决策 **A4**：AUTO 只保留**调度队列（dispatchKey）**、**调度器健康**和 **G3 操作入口**；删除原 AUTO-P01～P09 独立页面，订阅 → MKT，池 → FLT，P06～P09 → RUN。

| 原页面 | 处理 | 新归属 / 说明 |
|---|---|---|
| AUTO-P01 订阅列表 | **删除** | MKT-09（订阅列表） |
| AUTO-P02 订阅创建/编辑向导 | **删除** | MKT-10（订阅申请向导，含 Listing 选择与输出目标） |
| AUTO-P03 订阅详情 | **删除** | MKT-10（订阅详情/审批）；AUTO 只提供嵌入的**只读调度运行态子区** |
| AUTO-P04 执行池列表 | **删除** | FLT-P01（池列表） |
| AUTO-P05 执行池详情 | **删除** | FLT-P02（池详情）；AUTO 只显示**池状态徽标 + 深链** |
| AUTO-P06 运行监控 | **删除** | RUN-01（运行列表） |
| AUTO-P07 运行详情 | **删除** | RUN-02（运行详情）；AUTO 提供嵌入的**调度决策卡** |
| AUTO-P08 复核队列 | **删除** | RUN-03（复核队列） |
| AUTO-P09 复核详情 | **删除** | RUN-04（复核详情） |
| AUTO-M01 停用订阅 | **删除** | MKT-10（停用订阅） |
| AUTO-M02 终止运行 | **删除** | RUN-02 / RUN-05（终止） |
| AUTO-M03 手动触发 | **删除（G1）** | 一期不开放，P1 再议 |
| AUTO-M04 池 DRAINING | **删除** | FLT-P02（平台运维） |
| AUTO-M05 复核决策 | **删除** | RUN-04（复核人） |

**保留并新增**

| ID | 名称 | 路由（建议） | 类型 | 主要角色 |
|---|---|---|---|---|
| AUTO-01 | 调度队列 | `/runtime/dispatches` | 列表 + 操作 | AUTO 值班、审计员（只读）、运行运维（只读深链） |
| AUTO-02 | 调度器健康 | `/runtime/scheduler` | 监控页 | AUTO 值班、平台运维（只读）、审计员 |
| AUTO-03 | 派发详情 | `/runtime/dispatches/:dispatchKey`（抽屉/overlay） | 详情 | AUTO 值班、审计员 |
| AUTO-M01 | 取消排队确认 | 模态 | 操作确认 | AUTO 值班 |
| AUTO-M02 | 重试确认 | 模态 | 操作确认 | AUTO 值班 |
| AUTO-M03 | 死信重放确认 | 模态 | 操作确认 | AUTO 值班 |

> 编号说明：旧 M01～M05（停用订阅/终止运行/手动触发/池 DRAINING/复核决策）已随 A4/G1 删除；新 M01/M02/M03 仅指 G3 的取消/重试/死信重放，不复用旧语义。

**嵌入组件（不在 AUTO 建页）**

| 组件 ID | 名称 | 宿主页面 | 说明 |
|---|---|---|---|
| AUTO-C01 | 调度决策卡 | RUN-02 TaskRun 详情 | 只读：dispatchKey、策略、候选过滤（`CAND_*`）、评分、容量快照、最终选择、decidedAt；深链 AUTO-03 |
| AUTO-C02 | 订阅调度运行态子区 | MKT-10 订阅详情 | 只读：当前 ACTIVE revision、队列深度、最近派发、配额使用、告警；修改参数走 MKT 新 revision；深链 AUTO-01 |
| AUTO-C03 | 池状态徽标 | AUTO-01 / AUTO-C02 / 各处池引用 | 只读状态徽标（ACTIVE/PAUSED/DRAINING/CLOSED），点击深链 FLT-P02 |

## 2. AUTO 在系统中的位置

```text
运行中心（RUN workspace）
├── 运行监控 RUN-01          （执行事实，RUN）
├── 运行详情 RUN-02          （执行事实 + 嵌入 AUTO-C01 调度决策卡）
├── 复核队列 RUN-03 / 详情 RUN-04（复核，RUN）
├── 终止记录 RUN-05/06       （终止，RUN）
├── 调度队列 AUTO-01         ← 本包
├── 调度器健康 AUTO-02       ← 本包
└── 调度审计（深链 SEC）
```

```mermaid
flowchart LR
  MKT[MKT-09/10/11 订阅] -->|ACTIVE revision| SCH[AUTO 调度器]
  FLT[FLT-P01/P02 池与候选] -->|CAND_* 候选| SCH
  SCH -->|dispatchKey 派发记录| DQ[AUTO-01 调度队列]
  SCH -->|创建 Task/TaskRun| RUN[RUN-01/02 执行事实]
  DQ -->|G3 取消/重试/死信重放| SCH
  RUN -->|dispatchDecision 嵌入 AUTO-C01| RUN
  MKT -->|调度运行态子区 AUTO-C02| MKT
  DQ -->|池状态徽标深链| FLT
  MKT -->|订阅/修改参数| MKT
```

## 3. 角色与权限

### 3.1 角色

| 角色 | 说明 | AUTO 相关能力 |
|---|---|---|
| **AUTO 值班** | 调度运行值守（D3：调度 = AUTO 值班；G4 人员待定） | 查看队列/健康；取消排队、重试、死信重放 |
| 平台运维 | 池定义/配置/状态（FLT）；AUTO 只读 | 查看队列/健康（只读），池深链 |
| 审计员 | 合规查询 | 全部只读；导出按 SEC 策略 |
| 业务负责人 | 订阅负责人（MKT-10） | 通过深链查看本租户派发详情（只读） |
| 复核人 / 运行运维 | RUN 角色 | 通过 RUN-02 看调度决策卡；不在 AUTO 决策 |

### 3.2 权限矩阵

| 能力（建议 Action） | AUTO 值班 | 平台运维 | 审计员 | 业务负责人 | 说明 |
|---|---|---|---|---|---|
| `mkt.automation.dispatch.read` | ✓ | ✓ | ✓ | ✓（本租户） | 队列、健康、派发详情 |
| `mkt.automation.dispatch.cancel` | ✓ | — | — | — | 仅 QUEUED |
| `mkt.automation.dispatch.retry` | ✓ | — | — | — | REJECTED / 死信；使用当前 ACTIVE revision |
| `mkt.automation.dispatch.replay` | ✓ | — | — | — | 仅死信重放 |
| `mkt.pool.read` | ✓ | ✓ | ✓ | — | 池状态徽标只读 |
| `mkt.pool.manage` | — | ✓（FLT） | — | — | AUTO 不提供 |
| `mkt.automation.manage` | — | — | — | ✓（MKT） | 订阅参数/停用仅在 MKT-10 |
| `mkt.automation.review` | — | — | — | — | 深链 RUN-04；AUTO 不授予复核决策（P5：读写/决策一期不拆） |
| `sec.audit.read` | — | — | ✓ | — | 导出另需 `sec.audit.export` |

规则：

1. 菜单隐藏不是授权；深链与操作仍由 PEP 判定，返回统一 403/404。
2. AUTO **不提供**订阅审批、订阅参数修改、池写操作、复核决策、终止运行（全部深链）。
3. 池状态徽标只读；无 `mkt.pool.manage` 时不显示任何池操作。
4. G3 操作必须二次确认、写审计；AUTO 值班的 Action 在 SEC 注册（G3）。

## 4. 页面信息结构

### 4.1 AUTO-01 调度队列

```text
运行中心 / 调度队列                               [数据时间 08:00:12] [刷新] [自动刷新 15s]
调度队列
以 dispatchKey 为主键；派发 ≠ 执行成功；池状态只读，深链 FLT。

[排队中 3][派发中 1][已派发 8][异常 2][死信 1][重复 1][取消 1]   ← 全部为派发记录状态，不设"成功"
⚠ 调度器健康 DEGRADED：队列深度接近上限；[查看健康]（条件显示）

[状态 v][订阅 v][触发类型 v][池 v][时间范围 v][搜索 dispatchKey / taskId / subscriptionId]
[全部 20][排队中 4][派发中 1][已派发 5][拒绝·跳过 6][死信 2][重复 1][取消 1]（tab 与统计同源）

┌ 表格 ───────────────────────────────────────────────────────────────────────────────┐
│ dispatchKey │ 订阅（当前 ACTIVE revision） │ 触发 │ 状态 / 尝试 │ 池（只读徽标） │ Task│ 队列/TTL │ 更新 │ 操作 │
│ dk_q3... │ 供应商质量风险日报 r3 │ SCHEDULE 08:00 │ 排队中 · 第3位 │ quality-desk 生效中 │ — │ TTL 06:12 │ 08:00 │ 详情/取消 │
│ dk_d1... │ 财务月结对账 r2 │ SCHEDULE 07:50 │ 派发中 · 租约 30s │ finance-batch 生效中 │ — │ — │ 07:50 │ 详情 │
│ dk_p8... │ 工单升级 r2 │ API 07:42 │ 已派发 · TaskRun 运行中 │ plant-edge 排空中 │ RUN-02 │ — │ 07:42 │ 详情/深链 RUN │
│ dk_r2... │ 供应商质量风险日报 r3 │ API 07:30 │ 拒绝 · EVT_NO_CANDIDATE │ quality-desk │ — │ — │ 07:31 │ 详情/重试 │
│ dk_dl... │ 财务月结对账 r2 │ SCHEDULE 06:30 │ 死信 · 重试耗尽 │ finance-batch │ — │ — │ 06:45 │ 详情/重放 │
│ dk_dup...│ 供应商质量风险日报 r3 │ API 08:00 │ 重复（同 dispatchKey） │ — │ 既有 dk_q3 │ — │ 08:00 │ 详情 │
└─────────────────────────────────────────────────────────────────────────────────────┘
底部：G3 取消/重试/重放均使用订阅当前 ACTIVE revision；每次重试重新做候选判定并留痕。
```

信息优先级：**状态 → 订阅/当前 revision → 队列位次/TTL → 池状态 → Task/RUN 深链 → 操作**。

### 4.2 AUTO-03 派发详情（抽屉）

```text
┌ 派发详情 dk_... ──────────────────────────────────────────────── [关闭] ┐
│ 状态：排队中 · 第3位 · TTL 06:12         [取消排队（主）] [重试] [死信重放] │
│ 订阅：sub_... · 当前 ACTIVE r3 · 触发 SCHEDULE 08:00 · bucket ...         │
│ 派发：priority P2 · fire_at · created_at · attemptNo 1 · last_error             │
│ 池：pool.quality-desk · 状态徽标 生效中（深链 FLT-P02）                   │
│ 队列：位次/深度/上限/TTL/leaseExpiresAt/调度器实例                         │
│ 调度决策：策略 LOAD_AWARE@1 · 容量快照 · 候选表（CAND_*）· 选中资源 · decidedAt │
│ Task/RUN：taskId / RUN-02 深链（有 Task 时）                              │
│ 死信：deadLetterId / 原 eventId / 尝试次数 / 保留期 / 可重放？             │
│ 事件时间线：触发 → 入队 → 候选判定 → 派发 → Task 创建 →（执行事实由 RUN 提供）│
│ 审计：每次操作的操作者/时间/结果                                          │
└──────────────────────────────────────────────────────────────────────────┘
```

### 4.3 AUTO-02 调度器健康

```text
运行中心 / 调度器健康                              [数据时间] [刷新] [自动刷新 30s]
调度器健康
指标为运行观测；容量/延迟为建议目标，非实测承诺。

[调度器 HEALTHY/DEGRADED/DOWN] [主实例 sched-01] [最后心跳 3s] [单写租约有效]
[队列深度 12/200][排队等待 p95 4.2s][调度延迟 p95 1.8s][错过调度 0][DISPATCHING 租约重置 0]
[无候选拒绝率 1.2%][配额拒绝率 0.4%][重复触发 0.8%][跳过 0.3%][死信 1]

[健康告警] 队列深度 >0.8×上限 / 无容量拒绝率 >5% / 调度器心跳丢失 / 错过调度 / 租约重置
[调度器实例] 实例 │ 角色（主/备）│ 状态 │ 最后心跳 │ 最后 tick │ 版本 │ 单写租约
[队列与配额（跨订阅）] 订阅（当前 revision）│ 队列深度 │ 配额使用 │ 拒绝率 │ 告警 │ 深链 MKT-10
[触发接入拒绝] 时间 │ 订阅 │ 触发类型 │ 原因码（SUB_TRIGGER_REJECTED 等）│ 审计
[最近调度延迟趋势（示意）] 时间窗口 p50/p95，超过阈值标红
```

- 不设“成功”指标；调度侧只表达派发状态与延迟/拒绝。执行结果（完成/复核/投递）在 RUN 与 MKT 中分别表达（G6）。

## 5. 页面层级与导航

```mermaid
flowchart TD
  R[运行中心] --> RUN01[RUN-01 运行监控]
  R --> RUN02[RUN-02 运行详情]
  R --> RUN03[RUN-03 复核队列]
  R --> AUTO01[AUTO-01 调度队列]
  R --> AUTO02[AUTO-02 调度器健康]
  AUTO01 -->|打开行| AUTO03[AUTO-03 派发详情抽屉]
  AUTO01 -->|取消| M01[AUTO-M01]
  AUTO01 -->|重试| M02[AUTO-M02]
  AUTO01 -->|重放| M03[AUTO-M03]
  AUTO03 -->|深链| RUN02
  AUTO03 -->|深链| FLT02[FLT-P02 池详情]
  AUTO01 -->|订阅| MKT11[MKT-10 订阅详情]
  RUN02 -.嵌入 AUTO-C01.-> AUTO03
  MKT11 -.嵌入 AUTO-C02.-> AUTO01
```

导航规则：

1. AUTO 入口只在「运行中心」；不再出现在「Agent 市场」。
2. 页面路由与 API 路径分离（`/runtime/...` 不是 `/api/v1/...`）。
3. 深链一律新页面/抽屉 + 返回保留筛选；跨模块深链由目标模块负责权限与 404。
4. 无权限时入口隐藏，深链 403/404；不泄露派发记录存在性。

## 6. 跨页面数据传递

| 来源 → 目标 | 传递 | 规则 |
|---|---|---|
| AUTO-01 → AUTO-03 | `dispatchKey` | 抽屉打开时重读最新状态；终态不可操作 |
| AUTO-03 → RUN-02 | `taskId` / `runId` | 有 Task 才显示；RUN 权限独立判定 |
| AUTO-03 → FLT-P02 | `poolId` | 只读池状态；FLT 权限独立判定 |
| AUTO-01 → MKT-10 | `subscriptionId` | 当前 ACTIVE revision 与参数在 MKT 展示；AUTO 不复制 |
| MKT-10 / RUN-02 → AUTO | `dispatchKey` / `subscriptionId` | 嵌入组件只读；操作回 AUTO-01 |
| AUTO-01 → SEC 审计 | `requestId/traceId` | 按权限下钻 |

## 7. G3 操作语义（本包核心）

| 操作 | 允许状态 | 使用 revision | 结果 | 幂等/审计 |
|---|---|---|---|---|
| 取消排队 | `QUEUED` | 不涉及 | `CANCELLED`，**不创建 TaskRun** | 幂等；写审计；终态不可重复取消 |
| 重试 | `REJECTED` 且 `toolState=NOT_INVOKED`（不含死信；已执行/结果待核实/池/TTL/配额/输入不可）；最多 3 次 | **订阅当前 ACTIVE revision**；不在 ACTIVE 则拒绝 | **同 dispatchKey**；`attemptNo+1`；新建 `market_dispatch_attempt`（`runKind=RETRY`、`lineageId=subscriptionId`、当前 ACTIVE revision）；重新做候选判定（`CAND_*`）；新 TaskRun | 幂等键；写审计；不得选择旧 revision |
| 死信重放 | 仅死信、未重放、**非结果待核实** | **订阅当前 ACTIVE revision** | **同 dispatchKey**；`attemptNo+1`；新建 attempt（`runKind=REPLAY`、保留原 eventId）；重新候选判定；新 TaskRun | 需 `dispatch.replay`；写审计；不自动重放；**死信不可关闭**；结果待核实永不重放 |
| 手动触发 | — | — | **一期不开放（G1）** | P1 需 Architect 定义 bucket/配额/审计 |
| P0 准入 | — | — | **一期不开放（G2）**；字段保留，服务端拒绝 P0 | 向导/界面不提供 P0 |

**G3 约束**：

1. 重试/重放**不得换版本**：一律使用订阅当前 ACTIVE revision；若原派发 revision 与当前不同，弹窗必须显示“原 r2 → 当前 r3”，并说明将按 r3 重新判定。
2. 每次重试/重放都重新调用 FLT 候选判定，不能复用上次候选/评分（`CAND_*` 为最新结果）。
3. **重试/重放保持同一 `dispatchKey`**，`attemptNo+1` 并新建 `market_dispatch_attempt`（`runKind=RETRY|REPLAY`、`lineageId=subscriptionId`）；不产生第二条 `market_trigger_dispatch`。
4. Action 在 SEC 注册（具体名称待 SEC 确认）；AUTO 只展示能力投影。
5. RUN 只读深链；AUTO 不修改 TaskRun 执行事实。
6. 补偿类死信（如外部副作用补偿）不在 G3 范围，随 OQ-SEC-07。
7. **死信不可关闭**（N12/P9）：只读保留，非“结果待核实”死信唯一处置是死信重放；`INVOKED_RESULT_UNKNOWN`（结果待核实）永不重试/重放，仅人工核实/补偿；不提供关闭/删除入口。
8. **池状态对排队项**（AUTO-R2）：`PAUSED` 冻结 TTL（记 `ttlPausedAt`，超过 `maxPauseHoldMs` 拒绝 `EVT_POOL_PAUSED_TIMEOUT`）；`DRAINING` 立即拒绝 `EVT_POOL_DRAINING`；`CLOSED` 立即拒绝 `EVT_POOL_CLOSED`；运行中不因池状态终止。`CAND_*`（候选原因）与 `EVT_POOL_*`（池状态拒绝）分开表达。
9. **重试分类（TC-AUTO-01/02）**：工具执行状态来自 FLT 工具事件；**只有 `NOT_INVOKED`（工具未执行）才自动重试**，最多 3 次（attemptNo ≤4，每次新 TaskRun）；`INVOKED`（已执行）不自动重试；**`INVOKED_RESULT_UNKNOWN`（结果待核实）永不重试/重放**；死信归 AUTO、不可关闭、仅人工重放。

## 8. 页面—业务规则追溯

| 页面/组件 | 规则 | 采纳决策 / 契约 |
|---|---|---|
| AUTO-01 队列 | dispatchKey 主键、去重先于建 Task、不静默丢弃 | AS-INV-04/05、调度契约 §2/§3 |
| AUTO-01 队列 | 派发 ≠ 执行成功；不设成功标签 | G6、v3.1 §5.4 |
| AUTO-01 队列 | 使用当前 ACTIVE revision | A2、E2、G3 |
| AUTO-01 队列 | 池状态只读、深链 FLT | A4、FLT-D1/D3、N1 |
| AUTO-M01 取消 | 仅 QUEUED；CANCELLED 无 TaskRun | G3、C3 |
| AUTO-M02 重试 | 重新候选判定、新 TaskRun、当前 revision | G3、FLT `CAND_*` |
| AUTO-M03 重放 | 仅死信、保留 eventId、审计 | G3、订阅契约 §9 |
| AUTO-02 健康 | 心跳/延迟/错过调度/租约/拒绝率 | 调度契约 §5.2/§7、G3 |
| AUTO-C01 决策卡 | 候选过滤原因、评分、容量快照、可解释 | 调度契约 §4.3、`dispatchDecision` v1.1 |
| AUTO-C02 订阅子区 | 只读参数 + 运行态；修改走 MKT revision | A2、AS-INV-03 |
| AUTO-C03 池徽标 | 只读状态 + 深链 | A4、FLT-D1/D3 |
| 手动触发 / P0 | 一期不开放 | G1 / G2 |

## 9. 不做什么（范围边界）

| 不做 | 归属 |
|---|---|
| 订阅列表/向导/详情、订阅审批、暂停/停用/参数修改 | MKT-09/10/11（审批由 SEC） |
| 池定义/配置/容量/候选/DRAINING/关闭 | FLT-P01/P02 |
| 运行监控、运行详情、复核队列/详情、终止、补偿 | RUN-01～06 |
| 手动触发 | 一期不开放（G1，P1 再议） |
| P0 优先级准入 | 一期不开放（G2，P1 再议） |
| 池容量指标定义 | FLT + Architect（AUTO 只消费） |
| DSH 门禁页/资源状态页 | FLT（N8） |

## 10. 评审引导（Human 评审点一：页面结构）

1. AUTO 只保留“调度队列 + 调度器健康”是否足够？是否还需要独立“死信”页（本设计用 tab）？
2. 派发详情用抽屉而非独立页，是否影响排障与审计？
3. G3 三个操作（取消/重试/重放）放在队列行与抽屉，是否符合值班操作习惯？
4. 调度决策卡嵌入 RUN-02、运行态子区嵌入 MKT-10，是否比 AUTO 自建详情更合理？
5. 调度器健康的指标与告警是否覆盖值班需要？是否缺“调度器实例/租约”信息？

未确认前本 IA 保持 `draft-for-human-review`。


