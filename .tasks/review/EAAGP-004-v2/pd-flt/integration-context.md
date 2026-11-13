# FLT 系统位置、集成关系与流程核对（设计前置）

- 文档状态：`proposed`（Human 评审前的定位核对；**不是架构决策**）
- 日期：2026-11-12
- 目的：先对齐“FLT 在系统里是什么、和谁集成、主流程如何”，再据此评审 FLT 的页面结构与功能点
- 证据口径：只引用已落盘文档与代码；现状与目标态分开标注；文档间冲突原样列出，不代决策

## 1. 一句话定位

**FLT（Fleet / 舰队与运行时）是“运行载体”板块**：它管理 DSH 节点、运行时实例、Assignment 接单事实，以及本次新增的 **DSHResource 资源身份 + attestation 证明 + 车队标签/容量数据**。它给市场（MKT）提供“哪些资源可见”的门禁事实，给自动化调度（AUTO）提供“哪些资源可作候选”的数据，但**不拥有**市场目录、订阅、调度决策和会话装载。

> 关键区分（ADR-10 / ADR-0005）：`node`（主机）≠ `runtime_instance`（DSH 进程）≠ `DSHResource`（市场/门禁/池成员视角的资源身份）；`registered`（门禁事实）≠ `ready`（部署事实）≠ `可接单`（Assignment + accept_new_tasks）。

## 2. FLT 在板块图中的位置（目标态）

依据：[架构蓝图 v2.1 §3.1](../../../../docs/architecture/架构蓝图.md)（L97–166）、[技术方案 v1.2 §1.3](../../../../docs/architecture/技术方案.md)（L53–121）。

```mermaid
flowchart TB
  subgraph U["用户与入口"]
    ADMIN["管理后台（治理面）"]
    DSHC["DSH 客户端（消费面）"]
  end

  subgraph OPS["运行与调度域（中心治理面）"]
    FLEET["⑤ FLT 舰队注册<br/>DSHResource / attestation / 节点·实例·Assignment"]
    AUTO["⑧ AUTO 自动化与调度<br/>Scheduler / ExecutionPool / 配额 / 复核"]
    RUN["⑥ RUN 运行台账<br/>Task / TaskRun / Lease / 证据"]
    DELIV["⑪ DELIV 会话资源交付<br/>ReleaseManifest / SessionManifest / Ready"]
  end

  subgraph GOV["安全与治理域"]
    SEC["④ SEC Principal / Decision / Action / 审批"]
    PDP["③ PDP 策略中心（PEP 判定）"]
    GW["⑩ Tool Gateway / ToolGrant"]
    AUD["审计 / OTel / SOC"]
  end

  ADMIN --> FLEET
  ADMIN --> AUTO
  DSHC --> DELIV

  AUTO -->|"读池/候选/容量"| FLEET
  AUTO -->|"建 Task/TaskRun"| RUN
  MKT["MKT 市场域<br/>Listing / Grant / Subscription"] -->|"订阅绑定池"| AUTO
  DELIV -->|"会话前资源门禁"| FLEET
  GW -->|"ToolGrant 绑定会话/资源"| DELIV
  FLEET -->|"资源 Principal / 门禁判定"| PDP
  FLEET --> SEC
  RUN --> AUD
```

**FLT 的边界（目标态）**

| 层 | FLT 拥有 | FLT 不拥有（消费/被集成） |
|---|---|---|
| 资源身份 | `DSHResource`、`resourceId`、tenant 绑定、node/instance 映射、fleetTags、runtime 能力、容量、lastSeen | 证书/密钥信任库、Principal/Decision（SEC） |
| 证明 | attestation 挑战、`attestationDigest`、TTL、复证、暂停/吊销、轮换 | Approval 流程（SEC）、审计存储（RUN/AUD） |
| 舰队事实 | node / runtime_instance / runtime_assignments 的既有健康与接单语义（ADR-0005 不变） | Task/TaskRun 状态机（RUN）、调度评分/排队（AUTO） |
| 池数据 | **池成员候选数据**（标签/兼容/容量/健康过滤，见 §5 归属待定） | 订阅、触发器、配额、复核、停用（AUTO/MKT） |
| 门禁 | `/api/v1/market/dsh/*` 的资源门禁规则与拒绝语义 | 市场目录内容（MKT）、DSH 端提示页（MKT/DELIV） |

## 3. 现状 vs 目标态（必须分开，避免把目标态当已完成）

| 对象 | 现状（代码/表已存在） | 目标态（ADR-10 新增） | 证据 |
|---|---|---|---|
| 节点 | `node(id,tenant_id,status,last_seen)` | 扩展 fleetTags/attestation 引用 | `governance/db/migration-v31-node.sql` |
| 实例 | `runtime_instance(runtime_version,desired_release,observed_*,status,accept_new_tasks,last_heartbeat)` | 心跳 v2 增加 resourceId/digest/容量/assignments | 同上 + `migration-v31-node.sql` |
| Assignment | `runtime_assignments(state,accept_new_tasks,observed_accept_new_tasks,last_heartbeat,last_error)`，**发布/接单最小权威** | 语义不变；资源暂停/吊销时停止派发 | `migration-v31-assignment-authority.sql`、`fleet-v1.ts` L252/L580 |
| mTLS | `enrollment_tokens`、`node.certificate_fingerprint`、`node.enrollment_status` | 资源身份与 tenant/证书/密钥强绑定 | `migration-v31-mtls.sql` |
| 舰队 API | `/enrollment-tokens`、`/nodes`、`/runtime-instances`、心跳、desired、commands、`/task-runs`、`/runtime-assignments` | 新增资源 register/attest/heartbeat、池/候选/门禁 | `governance/src/fleet-v1.ts` L85–567 |
| 控制台 | 运行中心：Node 与实例 / 岗位 Assignment / Task·TaskRun / 运行台账 | 新增资源/池/健康/门禁视图 | `console/src/App.tsx` `navGroups.runtime` |
| DSHResource | **不存在** | 新增实体/表/API/门禁 | Architect 契约 §4、§7 |
| attestation | **不存在** | 新增表/挑战/TTL/复证/吊销 | `resource_attestation` 表（技术方案 §8） |
| ExecutionPool | **不存在** | 新增池对象/表/候选查询 | ADR-9、契约 §3 |
| 市场门禁 | **不存在** | `/market/dsh/*` 门禁 | ADR-10 |

> 现状证据：`governance/src/fleet-v1.ts` 中不存在 `market/dsh`、`resources`、`pools` 路由；`node-agent` 只做 node/instance 注册、心跳与轮询。

## 4. 集成关系（上下游 + 契约方向）

| 方向 | 对方板块 | 集成内容 | 契约/现状 | 对 FLT UI 的含义 |
|---|---|---|---|---|
| 上游 | **SEC** | Principal v2（resourcePrincipal）、Action 注册、证书/密钥信任库、吊销策略、审计 | Architect 影响方案 FLT §3：C-02 需对齐、C-04 撤权语义 | 页面能力投影/403 由 SEC 决定；UI 不推断权限 |
| 上游 | **DSH Runtime / node-agent** | enrollment token→node 注册→mTLS→资源注册→挑战签名→心跳 v2→复证 | FLT-EXT-01/02；`node-agent.mjs` 现状 | 注册向导必须按“节点侧动作 + 管理面动作”分步表达 |
| 上游 | **FLT 既有运行时** | node/instance/Assignment/Desired-Observed；Assignment=接单权威 | ADR-0005、`fleet-v1.ts` | 资源页必须区分 registered/ready/可接单，不能替代 Assignment 页 |
| 下游 | **MKT** | 市场目录门禁：REGISTERED+attestation+tenant；未注册空/403 | ADR-10、PR-28；MKT D01 | FLT 定义门禁语义；DSH 端“未注册提示”归 MKT/DELIV |
| 下游 | **AUTO** | 池候选（标签/兼容/租户/容量/健康/Assignment ready）、容量与排队 | 调度契约 §4（C1–C9）、`EVT_NO_CAPACITY` | 池页展示“容量/候选原因”，调度决策/排队/复核归 AUTO |
| 下游 | **RUN** | 资源状态→accept_new_tasks、派发停止、运行中终止/Lease | ADR-0005/ADR-14、RUN 契约 | FLT 只展示“对运行的影响”，不重绘运行监控 |
| 下游 | **DELIV** | 会话创建前资源门禁；吊销级联 Lease/ToolGrant | 资源门禁契约 §4.4、DELIV 契约 | FLT 不设计 SessionManifest/Ready 页 |
| 下游 | **GW** | 池兼容矩阵中的 tool namespace 仅做候选过滤；ToolGrant 绑定资源 | GW 契约 | FLT 不设计工具注册表 |
| 审计 | **SEC/RUN/AUD** | 资源注册/证明/拒绝访问事件、吊销级联 | EP-INV-06、R-04/R-05 | P10 只读展示，导出/保留策略待定 |

## 5. 文档间归属冲突（已由 Lead 决策 D1，见 §9）

### 5.1 ExecutionPool 的归属在四份权威/准权威文档中不一致

| 文档 | 表述 | 证据 |
|---|---|---|
| 架构蓝图 v2.1 | `ExecutionPool` 在 **AUTO ⑧ 自动化与调度** 板块 | `docs/architecture/架构蓝图.md` §3.1 L125–130 |
| ADR-9（accepted） | AUTO 决策包含 `ExecutionPool`（标签/兼容/容量/租户/策略）与容量口径 | `docs/adr/0007-automation-scheduling-module.md` L11–20 |
| 技术方案 v1.2 | `execution_pool` 表归属 **MKT** | `docs/architecture/技术方案.md` §8 L292（增补表清单） |
| Architect FLT 影响方案 | `ExecutionPool` 表**归 MKT**，但“资源数据源在 FLT”；池候选查询归 FLT（FLT-EXT-03） | `.tasks/review/EAAGP-004-v2/architect/module-impact-plans/flt.md` L18/L30 |
| Architect 执行池契约 | 池对象（标签/兼容/容量/策略/成员）定义在 **FLT 契约** §3 | `architect/execution-pool-and-dsh-registration.md` §3、R-06 |
| T4-FLT Task Order | Checklist 含 **ExecutionPool（标签/容量）**；技术边界禁止 UI/MKT | `.tasks/approved/T4-FLT/task-order.md` L26、L32–34 |
| T4-AUTO Task Order | Checklist 含 **ExecutionPool 调度**；依赖 T4-FLT | `.tasks/review/EAAGP-004-v2/T4-task-orders.md` L304–314 |

**核对结论**：文档实际上隐含了“**池对象/数据定义**”与“**池的调度使用**”两层，但没有把所有权写清：
- 池的**定义/数据**（标签、兼容、容量、租户、候选查询）≈ FLT（资源视角）；
- 池的**调度使用**（评分、排队、配额、复核、停用）≈ AUTO（ADR-9）；
- 表的物理归属在技术方案里却写成 MKT（与 ADR-9/蓝图不一致）。

**对 UI 的直接影响**：FLT 的 P17 执行池页面写权限。**Lead 已决策 D1=A：FLT 拥有池定义/配置（标签/兼容/容量/候选），AUTO 只做调度使用，池表归 FLT**（技术方案 v1.2 §8 的 MKT 归属将更正）。

### 5.2 P17/P21 页面在 IA 中的落位不一致

| 文档 | 落位 |
|---|---|
| 平台 IA | P17 在「Agent 市场」工作区 `/market/pools`；P21「资源与执行器」在管理后台 | `information-architecture.md` L270/L317 |
| 本 PD 包 | 放在「运行中心 · 舰队与资源」（便于运维日常） | `pd-flt/information-architecture.md` §2 |
| 蓝图 | FLT 在“运行与调度域 ⑤ 舰队注册”；AUTO ⑧ 调度 | 蓝图 §3.1 |

**核对结论**：这是 IA 归属问题，不是技术问题。**Lead 已决策 D2=C：双入口同页**（运行中心为主，Agent 市场/订阅页深链同一页）。

## 6. 核心流程图（基于契约）

### 6.1 资源注册、attestation 与门禁

```mermaid
sequenceDiagram
  autonumber
  participant ADM as 管理员（后台）
  participant AG as node-agent / DSH
  participant FLT as FLT 资源注册
  participant SEC as SEC（Principal/信任库）
  participant MKT as MKT 市场目录
  participant DELIV as DELIV 会话

  ADM->>FLT: 创建一次性 enrollment token（tenant,node,TTL）
  AG->>FLT: POST /nodes（token → 证书签发）
  FLT-->>AG: mTLS 证书
  AG->>FLT: POST /market/dsh/resources/register（公钥,tenant,tags,runtime,nonce）
  FLT->>AG: challenge(nonce)
  AG->>FLT: 签名 challenge（Ed25519）
  FLT->>SEC: 校验证书/租户/Action（PDP/PEP）
  FLT-->>AG: REGISTERED + attestationDigest + TTL
  loop 周期复证（≤TTL）
    AG->>FLT: POST /resources/{id}/attest（挑战签名 + 证据）
    FLT-->>AG: 新 digest / TTL（失败不延长）
  end
  AG->>FLT: POST /resources/{id}/heartbeat（digest/容量/assignments）
  Note over FLT: 过期/暂停/吊销 → fail-closed
  AG->>MKT: GET /market/dsh/listings（门禁）
  MKT->>FLT: 资源门禁判定（REGISTERED+attestation+tenant）
  alt 通过
    MKT-->>AG: 200 items=[...]
  else 未注册/过期/暂停/吊销
    MKT-->>AG: 列表 200 items=[] / 动作 403
  end
  AG->>DELIV: 创建会话（资源门禁）
  DELIV->>FLT: 校验资源状态
```

### 6.2 门禁判定（每次 `/market/dsh/*`）

```mermaid
flowchart TD
  A[请求 /market/dsh/*] --> B{mTLS 证书有效?}
  B -- 否 --> D1[401/403 拒绝 + 审计]
  B -- 是 --> C[服务端解析 resourceId（不自报权威）]
  C --> E{status=REGISTERED?}
  E -- 否 --> D2[列表:200空 / 动作:403 + 原因码]
  E -- 是 --> F{attestationExpiresAt > now?}
  F -- 否 --> D3[403 SHR_ATTESTATION_EXPIRED]
  F -- 是 --> G{请求 tenant == 资源 tenant?}
  G -- 否 --> D4[403 SHR_TENANT_MISMATCH]
  G -- 是 --> H[允许 + resource_access 审计]
```

### 6.3 池 → 调度 → 执行（AUTO 主流程，FLT 提供候选数据）

```mermaid
flowchart LR
  T[触发器 SCHEDULE/API/MONITOR] --> S[Dispatcher：订阅 ACTIVE/版本/配额/去重]
  S --> K[dispatchKey 幂等入队]
  K --> C[候选过滤：REGISTERED+attested+tenant+兼容+Assignment ready+健康+容量]
  C -->|有候选| R[LOAD_AWARE 评分]
  R --> TK[创建 Task(mode=EVENT)+TaskRun DISPATCHING]
  TK --> N[节点按 Assignment 轮询领取并二次校验]
  C -->|无候选/无容量| Q[排队 + 告警]
  Q -->|超 TTL| RJ[拒绝 EVT_NO_CAPACITY + 审计]
  TK -->|高风险| RV[AWAITING_REVIEW → 复核 → 生效/终止]
```

### 6.4 资源状态联动（暂停/吊销/证明过期）

```mermaid
flowchart TD
  R[资源 suspend/revoke/attestation 过期] --> P[停止派发：accept_new_tasks=false]
  P --> C[从所有池候选排除]
  C --> M[市场目录不可见 / 动作 403]
  P --> L[Lease / ToolGrant 级联失效]
  L --> T[运行中任务按安全点终止（partial）]
  R --> A[写审计：原因码/requestId]
  R --> G[恢复需复证 + 管理员确认]
```

## 7. 从集成事实推导的设计思路（不是功能点清单）

### 7.1 六条设计约束

| # | 集成事实 | 设计约束 | 界面落点 |
|---|---|---|---|
| 1 | 资源门禁是市场/会话/工具的共同前置（ADR-10） | **门禁先于体验**：任何资源页先回答“是否可见/可用”，不先展示容量 | 资源列表/详情的门禁判定区 |
| 2 | registered ≠ ready ≠ 可接单（ADR-0005） | **三条事实分开表达**，禁止单一绿色汇总 | 资源详情「门禁/证明/Assignment」分区 |
| 3 | attestation 是 TTL 证据，过期 fail-closed | **证明倒计时常驻**，过期即红 + 恢复动作 | 列表/详情/健康 |
| 4 | 池成员判定是服务端硬条件链（C1–C9） | **候选可解释**：逐条 PASS/FAIL + 原因码，不静默过滤 | 池候选页 |
| 5 | 容量以中心计数为准、节点上报交叉校验（FLT-EXT-05） | **容量是调度输入，不是 ready 证据**；展示 asOf/UNKNOWN | 池列表/详情/健康 |
| 6 | 无容量必须排队+告警，不静默丢弃（PR-29） | **无容量可见**；危险操作二次确认 | 池详情/健康 |

### 7.2 四层信息架构（由集成关系推导）

```text
① 资源身份层（DSHResource）         → 资源列表、资源详情、注册向导
② 证明与健康层（attestation/heartbeat）→ 资源详情、生命周期、健康看板
③ 池与候选层（资源视角）            → 执行池列表/详情/候选匹配/向导
④ 门禁与审计层（gate + audit）       → 门禁与拒绝审计、拒绝事件
```

这四层对应集成图里的四条接口边界：**身份 → SEC；证明 → 信任库；池 → AUTO；门禁 → MKT/DELIV**。页面按边界分组，避免把“池调度监控”和“池配置”混在一页。

### 7.3 三条核心用户旅程（先于功能点）

| 角色 | 旅程 | 关键判断 | 页面 |
|---|---|---|---|
| 平台运维 | 资源不可用 → 找到原因 → 修复（复证/轮换/恢复） | 是证明过期、心跳断、还是注册状态？ | 健康 → 资源详情 → 生命周期 |
| 平台运维 | 池无候选/容量不足 → 定位 → 调整 | 是标签/兼容/证明/容量哪一环？ | 池列表 → 详情 → 候选匹配 |
| 安全/审计 | 拒绝访问 → 解释 → 追溯 | 是未注册、过期、暂停还是跨租户？ | 门禁与拒绝审计 → 资源详情 → 审计 |

### 7.4 状态策略（由失败模式反推，而不是“补状态”）

集成失败模式直接映射为状态矩阵：

| 失败模式 | 状态 | 界面原则 |
|---|---|---|
| 未注册/未证明 | S-REG | 目录空/动作 403，不泄露存在性 |
| 安全失败（INVALID/吊销/手动/越权） | S-ATT-SECURITY | 红 + 立即终止（安全点）+ revocationEpoch+1 |
| 时效过期（TTL/离线/抖动） | S-ATT-TIMELINESS | 红/琥珀 + 只阻断新任务 + Lease TTL |
| 心跳 > 3× | S-UNREACH | 红 + 不接单 + 容量最后已知 |
| 无容量 | S-NOCAP | 排队 + TTL + 告警 |
| 池 revision 冲突 | S-C | 不覆盖，刷新重试 |
| 容量/负载未知 | S-U | UNKNOWN，不显示 0 |
| 读取失败 | S-X | 错误面板 + requestId，不伪装空 |
| 无权限 | S-D | 403，不渲染对象名/数量 |

### 7.5 页面边界（本设计包“做/不做”）

| FLT UI 做 | FLT UI 不做（其他板块） |
|---|---|
| 资源身份/注册/证明/复证/轮换/暂停/吊销 | 市场 Listing/目录/授权（MKT） |
| 资源健康、心跳、容量、门禁判定与拒绝审计 | 订阅/调度评分/排队/复核/停用（AUTO） |
| 池的标签/兼容/容量视图与成员候选**（写权限待 §5 决策）** | 会话装载/Ready/Lease（DELIV）；TaskRun 监控/终止（RUN） |
| 从资源/池下钻到既有 Node/Assignment 页 | 重绘 Node/Instance/Assignment/TaskRun 既有页面（复用） |

## 8. ExecutionPool 与 DSHResource 的关系

**一句话**：池是「选择器 + 容量策略」，资源是「被选择的身份与能力」；二者是**按规则动态计算的多对多投影关系**，不是归属、包含或独占关系。

```mermaid
flowchart LR
  subgraph R["DSHResource（资源身份/能力/事实）"]
    R1["resourceId / tenantId"]
    R2["node + runtimeInstance"]
    R3["fleetTags[] / runtime 版本+能力"]
    R4["REGISTERED + attestation TTL"]
    R5["capacity / lastSeen / drift / assignments"]
  end
  subgraph P["ExecutionPool（选择器/策略）"]
    P1["tenantScope"]
    P2["fleetTags AND 选择器"]
    P3["compatibility 兼容矩阵"]
    P4["capacity 逻辑上限 + 队列/预留"]
    P5["dispatchPolicy 策略"]
  end
  R1 -->|"tenant 必须匹配"| P1
  R3 -->|"标签 AND / 运行时兼容"| P2
  R3 -->|"版本/能力/命名空间"| P3
  R4 -->|"REGISTERED + 未过期（硬门禁）"| M["成员关系（动态多对多）"]
  R5 -->|"心跳/drift/容量（健康与负载）"| M
  P2 --> M
  P3 --> M
  M -->|候选| D["AUTO Dispatcher"]
  D -->|"还需 Assignment ready + accept_new_tasks"| A["Assignment / TaskRun"]
```

### 8.1 关系维度

| 维度 | 规则 | 证据 |
|---|---|---|
| 成员资格 | `tenant 匹配` ∧ `fleetTags AND` ∧ `runtime 兼容矩阵` ∧ `REGISTERED` ∧ `attestation 有效` ∧ `心跳/drift 正常`；全部通过才 MEMBER | 契约 §3.2、调度契约 §4.1 C1–C9 |
| 基数 | 一个池 N 个成员；**一个资源可属于多个池**（多对多、动态变化） | 契约 §3.2 |
| 数据方向 | 池**读**资源属性；池**不写**资源；资源生命周期独立于池 | EP-INV-04 |
| 容量关系 | 池 `maxConcurrentRuns` 是逻辑上限；实际并发 = `min(池上限, Σ成员资源并发, 订阅 maxConcurrency, 配额)`；池不预留具体资源 | 契约 §3.2 |
| 租户关系 | 池 `tenantScope` 与资源 tenant 必须一致；一个资源只属于一个租户；池不跨租户 | EP-INV-03 |
| 接单关系 | 池成员只是**候选**；能否接单还要 `Assignment.state=ready` + `accept_new_tasks` + `observed_accept_new_tasks` | ADR-0005、调度契约 C4 |
| 门禁关系 | 未注册/未证明资源**不能**成为池成员（成员资格要求 REGISTERED + attestation 有效） | EP-INV-02 |
| 持久化 | **D5 已定：动态派生、不物化成员**；仅调度时点物化派发决策（审计/幂等）；`market_pool_member` 应删除或降级为带 TTL 的只读缓存 | Lead 2026-11-12 D5、契约 §3.2 |
| 审计 | 池配置/状态变更、资源注册/证明/拒绝访问写审计；成员变化是否单独审计取决于派生/物化口径 | EP-INV-06 |

### 8.2 明确“不是”这些关系

- **不是归属/父子**：池不拥有资源，不创建/销毁资源；池关闭不影响资源状态。
- **不是安装/绑定**：池成员不是把资源“装进”池，不独占；同一资源可同时服务多个池（M-04：不绑定单客户端）。
- **不是容量所有权**：池容量不是资源容量的权威总和；资源并发是全局共享的，**跨池「成员理论槽位（共享）」/池内可供不可相加；有效并发按资源全局并发扣减**。
- **不是可接单**：成员 ≠ ready ≠ 可接单；调度还要 Assignment 与容量/订阅条件。
- **不是静态名单**：成员随资源标签、注册状态、证明、心跳、兼容变化而自动变化；“移除成员”的正确操作是改标签/修复资源，不是手工删除关系。

### 8.3 状态联动方向

| 变化 | 对池的影响 | 对资源的影响 |
|---|---|---|
| 资源 PENDING/SUSPENDED/REVOKED | 立即从所有池候选排除 | —（自身状态） |
| 资源 attestation 过期 | 立即从所有池候选排除（fail-closed） | 市场门禁拒绝 |
| 资源心跳 > 3× / drift | 从候选排除，容量为最后已知值 | 不接新任务 |
| 资源标签/兼容变化 | 成员关系重新计算（可能进出多个池） | 资源本身不变 |
| 池 PAUSED/DRAINING/CLOSED | 停止/拒绝新调度 | **不影响资源状态**，资源仍可在其他池服务 |
| 池容量/策略变更 | 影响调度与排队，不改变成员资格 | 不变 |

### 8.4 对 UI 的影响

- **池详情/P03**：展示“成员摘要 + 候选与排除原因”，成员数来自服务端判定，不在前端用标签自行计算。
- **资源详情（已补，D5）**：新增“匹配的池”反查条（动态派生、不物化；未命中说明原因；可点击进入候选），见功能点 FP-RES-09、截图 12。
- **容量表达**：池页显示 `dispatchableNow` + 「成员理论槽位（共享）」，注明“资源槽位全局共享、跨池不可相加”；全局口径看 P09 L3 去重摘要。
- **不提供“手动添加/移除成员”按钮**：成员由标签/兼容/状态/健康决定；运维动作是改标签或修复资源/证明。
- **资源吊销/证明过期**：自动从所有池消失，不需要逐池驱逐；UI 应显示“已自动排除”的原因码。

### 8.5 D5 已定口径与待 Architect 落契约

1. **D5 已定**：成员关系**实时派生、不物化**；资源吊销/证明过期自动从所有池排除；仅调度时点物化 `dispatchDecision`（审计/幂等）。
2. **D5 已定**：容量按**资源全局并发**扣减；池页标注“跨池不可相加”；池内 `dispatchableNow` 是快照，不是全局可调度容量。
3. 待 Architect：`market_pool_member` 若保留，只能作为带 TTL 的只读缓存，不得作权威；候选 API 以“动态派生 + 排除原因码”为准。
4. 待 Architect：成员变化不单独审计（派生结果），但调度时点的 `dispatchDecision` 必须记录候选与原因，供审计与幂等。

## 9. 定位决策（Lead 已确认 2026-11-12）

| ID | 决策 | 对 FLT 的影响 |
|---|---|---|
| **D1** | A：FLT 拥有池定义/配置（标签/兼容/容量/候选）；AUTO 只做调度使用；**池表归 FLT**（技术方案 §8 的 MKT 归属将更正） | 池组包含新建/编辑/暂停/排空/关闭；AUTO 页面只读池/深链 |
| **D2** | C：**双入口同页**（运行中心为主，Agent 市场/订阅页深链同页） | 同一 pageId/路由；订阅页 `?poolId=` 定位 |
| **D3** | B：**配置=平台运维，调度=AUTO 值班** | 写按钮按 `mkt.pool.manage` 投影；AUTO 值班只读 |
| **D4** | B：既有 Node/Assignment/TaskRun **复用不重绘**，只扩展入口+深链 | FLT 不新增运行监控页面，资源/成员提供深链 |
| **D5** | **动态派生、不物化成员**；自动排除；仅调度时点物化派发决策；容量按资源全局并发；池页“跨池不可相加”；不提供手工加/移成员 | 资源详情“匹配的池”反查；池页容量提示；无成员增删按钮 |

> 原“历史实例无 DSHResource”= OQ-31，仍待 Manager/SEC；“门禁消费端归属”= OQ-FLT-06，仍待 MKT/DELIV 对齐。功能点见 [functional-points.md](./functional-points.md)。

## 10. 结论

1. FLT 的定位应表述为：**资源身份与证明层 + 舰队运行事实 + 池候选数据**；不是“市场板块”，也不是“调度器板块”。
2. 与 MKT/AUTO/RUN/DELIV/SEC 的边界清晰；ExecutionPool 归属已由 **D1** 定：FLT 拥有池定义/配置，AUTO 只调度使用，池表归 FLT。
3. FLT PD 包（10 页）按 **D1=A** 设计；功能点已按 D1–D5 展开为 64 项，见 [functional-points.md](./functional-points.md)。
4. 设计思路的核心是“**先门禁、后可用、再容量**”：资源身份/证明决定“能不能被看到”，Assignment 决定“能不能接单”，池/容量决定“还能不能接新任务”，三者不能压缩成一个状态。

> D1–D5 已由 Lead 确认（2026-11-12）；Design Baseline 仍待 Human 三评审点确认后冻结，本文件不构成实施授权。


## 11. 2026-11-12 返工与采纳决策（补充核对）

> 依据：`decisions/adopted-decisions.md`、`pd-flt/flt-rework-task.md`、`architect/contract-rework/b4-b7-b8/`、`design-review-decision-table.md`。本节优先于前文的“待确认”表述。

| 决策 | 内容 | 对 FLT 设计的影响 |
|---|---|---|
| **N1 / FLT-D1~D5** | `execution_pool` 定义/配置/候选归 FLT；AUTO 只调度；D1~D5 重编号并补 Decision Log | 池写入口仅 FLT P02；AUTO-P01~P09 删除；MKT 只引用 `poolId` |
| **A1** | MKT-05/06/08/11/12 归 SEC；MKT 保留发现/上架/申请向导/我的申请/只读详情 | FLT 不设计市场/申请页；池深链来自 MKT-10 |
| **A2** | 订阅对象/页面归 MKT；MKT-10 嵌**只读**调度子区；池只引用 `poolId` 深链 FLT | 池页为唯一写入口；订阅页只读跳转 |
| **A4** | AUTO 只保留调度队列+调度器健康+G3 操作；AUTO-P01~P09 删除 | 池状态徽标深链 FLT；无 AUTO 池页 |
| **F1** | 列表 200 空、动作 403 `SHR_*`；resourceId 服务端解析；MKT DSH-01 改 | 门禁语义不变；AC-1 证据改 DSH API 级 E2 |
| **H-F** | 合规声明保持 **informational**，不升硬门禁 | P06 合规 Tab/资源头标 informational |
| **B4** | 容量三层：L1 freeGlobal、L2 dispatchableNow（两闸取小）、L3 去重；主数字改 dispatchableNow，「成员可供」降级为「成员理论槽位（共享）」 | P01/P02/P04/P09 已改；P09 加去重全局摘要 |
| **D5** | 成员动态派生不物化；member/eligible 分层；候选 `CAND_*` 与门禁 `SHR_*` 分离；容量按资源全局并发 | P03 双列+原因码；匹配池反查 |
| **B2** | P07 节点侧独占密码学动作；管理面只签发 token/观察/请求 | P07 后续需按“节点执行中”只读化返工（本包已提示，重做待下一轮） |
| **B7** | 证明过期三分法：安全失败立即终止；时效过期只阻断新任务 + Lease TTL；S-ATT 拆两类 | P06/P08 已拆分 `SECURITY_FAILURE` / `TIMELINESS_EXPIRY`；P06 增加分类与运行影响；B7 关闭 |
| **B8** | 平台 CA/企业 CA import、M1 判定+快照、吊销双人复核、事件号、break-glass | P08 已落 **202 REQUESTED** + `securityIncidentId` + SoD + break-glass 24h；SEC 实现/注册仍 OPEN |
| **P11/N9** | 池状态只影响派发；PAUSED 冻结排队 TTL；DRAINING/CLOSED 排队 REJECTED；运行中不终止、不 bump epoch | P01/P02/P09 已落排队语义；OQ-FLT-03 关闭 |
| **A5** | Lease 归 DELIV 写、FLT 只读校验 | P06 已落心跳 `sessionLeases[]` 交叉校验（`LEASE_SEQUENCE_MISMATCH`），不建 Lease 页 |
| **N4** | 节点信任根/CA 归 SEC 签发登记；FLT 只消费指纹/验签结果 | P06/P07 已注明；FLT 不持有私钥/不代签 |

> 仍未关闭：B5 池状态机（DRAINING/排队/关闭）、B7 三分法落地、B8 信任根、A′ 管理面可见性最终确认。这些不在本轮 PD 返工闭环内，需 Architect/SEC/Manager 继续。
