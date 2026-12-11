# `execution_pool` 归属回写清单（MKT → FLT）与 D5 删除项

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未执行任何回写**，本文件是给 Manager/Architect 的补丁清单）
- 日期：2026-11-12（契约返工轮）
- 主责（按任务分工）：**Manager 负责回写**；Architect 提供精确补丁文本与验证方法
- 返工来源：`joint-check-rework-task.md` P0-9（Owner=Manager）；`joint-check-sec-flt.md` §6、OWN-JC-01～06、§9.2 FIX-05～08/FIX-12～15、§11.2 第 7 条
- 唯一权威：`docs/architecture/技术方案.md` §8 L292–293（2026-11-12 已按 D1 修正为 **FLT**）。**本文件不改它**，只要求其他文档向它对齐。
- 效力：本轮只输出清单/补丁；**不修改**任何架构文档、ADR、Migration、生产代码。

---

## 0. 结论（一句话）

`execution_pool`（池定义/配置/候选）归 **FLT**；`dsh_resource` / `resource_attestation` 归 **FLT**；**AUTO 只调度使用、MKT 只引用 `poolId`**；`market_pool_member` **不建**。所有与这四句冲突的文档必须回写，技术方案 §8 为唯一权威。

---

## 1. 归属矩阵（回写基准）

| 对象/职责 | Owner | 不负责 |
|---|---|---|
| `execution_pool` 定义/配置（标签、兼容、容量、租户、策略、候选） | **FLT** | MKT 不建表、不写池 |
| 池的调度使用（评分、排队、配额、复核、停用） | **AUTO** | AUTO 不拥有池定义/表；只读候选 |
| 订阅 `poolSelector` | **MKT** | 只引用 `poolId`/标签；不复制池定义；不跨域 FK |
| 池运行指标/容量/健康事实 | **FLT** 提供 | AUTO 消费；MKT 不复制 |
| `dsh_resource` / `resource_attestation` | **FLT** | MKT 只读门禁事实；SEC 只消费 |
| 池成员关系 | **派生**（无表） | 任何表都不是成员权威（EP-INV-08） |

**物理命名建议**（联合校验 §6.3）：

| 逻辑名 | 建议物理名 | 禁止 |
|---|---|---|
| `execution_pool` | `flt_pool`（或保留 `execution_pool`） | `market_pool` |
| `dsh_resource` | `flt_dsh_resource` | `market_dsh_resource` |
| `resource_attestation` | `flt_resource_attestation` | `market_*` |
| 池成员 | 不建 | `market_pool_member` / `flt_pool_member` / `pool_member` |
| 可选缓存 | `flt_pool_member_cache`（默认不建） | 任何“成员权威”表 |

> API 路径可保留 `/api/v1/market/pools`（避免 D2 深链与既有契约大改），但契约必须注明“由 FLT 拥有，路径名不代表 MKT 所有权”。

---

## 2. 回写清单总表

| # | 文档 | 位置 | 现状 | 动作 | Owner | 优先级 | 本轮状态 |
|---|---|---|---|---|---|---|---|
| F-01 | `architecture-design-package.md` | §5.1 L182 | `ExecutionPool` 归 **MKT** | 改 **FLT** | Architect（Manager 协调） | P0 | 待回写 |
| F-02 | 同上 | §5.1 L183 | `DSHResource` 归 **MKT/FLT** | 改 **FLT** | 同上 | P0 | 待回写 |
| F-03 | 同上 | §5.3 L244 | `MKT Automation` 含 **Pool** | 拆为“FLT 池定义；AUTO 调度；MKT 订阅引用” | 同上 | P0 | 待回写 |
| F-04 | 同上 | §5.4 L268、L270 | ER 画 `MARKET_POOL_MEMBER` | 删除成员实体与两条关系；池改 `FLT_POOL` | 同上 | P0 | 待回写 |
| F-05 | 同上 | §5.4 L283–284 | 表清单 `market_pool`/`market_pool_member`/`market_dsh_resource` | 改 `flt_pool`/`flt_dsh_resource`；删成员表 | 同上 | P0 | 待回写 |
| F-06 | 同上 | §5.2 L204、L208 | MKT 域含 Pool；FLT 域只 Node/Instance/Assignment | MKT 域去 Pool；FLT 域加 Pool/DSHResource | 同上 | P1 | 待回写 |
| F-07 | 同上 | §5.5 L308 | Pool/Resource API 列在 MKT 概览 | 加注“由 FLT 拥有” | 同上 | P1 | 待回写 |
| F-08 | 同上 | §5.6 Event 线 L344–354 | `M` 承担池候选+评分 | 标注“FLT 提供候选；AUTO 评分” | 同上 | P1 | 待回写 |
| F-09 | 同上 | §5.7 L371 | `mkt.pool.read/manage` 主体描述 | 加注“FLT Owner；路径名不代表 MKT” | 同上 | P2 | 待回写 |
| F-10 | `tech-solution-v1.2-changes.md` | §2.1 L33 | MKT 括注含 **Pool** | 去 Pool，改“FLT” | Architect | P0 | 待回写 |
| F-11 | 同上 | §2.1 L35 | `DSH Resource Registry` 未标归属 | 标注 **FLT** | 同上 | P1 | 待回写 |
| F-12 | 同上 | §3.1 L78–79 | `execution_pool`/`resource_attestation` 已标 **FLT** | **保留**（已符合） | — | — | **已符合** |
| F-13 | 同上 | §3.2 L99 | 支撑表 `pool_member` | **删除** | Architect | P0 | 待回写 |
| F-14 | 同上 | §3.3 L115–116 | ER `EXECUTION_POOL ||--o{ POOL_MEMBER` | **删除两条关系** | 同上 | P0 | 待回写 |
| F-15 | 同上 | §3.4 L129–130 | 物理名 `market_pool`/`market_dsh_resource` | 改 `flt_pool`/`flt_dsh_resource` | 同上 | P0 | 待回写 |
| F-16 | 同上 | §6 L202 | P17 API `/market/pools` 未标归属 | 加注“FLT Owner” | 同上 | P2 | 待回写 |
| F-17 | 同上 | §7 §8 新章节 L222 | 对象列 `ExecutionPool` | 标注“FLT 定义；AUTO 消费” | 同上 | P1 | 待回写 |
| F-18 | `module-impact-plans/flt.md` | L18 | “`ExecutionPool` 表归 **MKT**，但资源数据源在 FLT” | 改 **FLT**；AUTO 只调度 | Architect | P0 | 待回写 |
| F-19 | 同上 | L15/L22 | `DSHResource` 新增，未标 Owner | 标 **FLT** | 同上 | P1 | 待回写 |
| F-20 | 同上 | L30 FLT-EXT-03 | 候选契约未提 `member/eligible/CAND_*` | 指向 `d5-pool-candidate-contract.md` | 同上 | P0 | 待回写 |
| F-21 | 同上 | L58 依赖 | “MKT（池/订阅）” | 改“FLT（池/资源）；MKT（订阅引用）” | 同上 | P1 | 待回写 |
| F-22 | `implementation-slices.md` | S2 L67 | S2 含 `market_dsh_resource` | 移出 S2；S2 只消费门禁 | Architect | P0 | 待回写 |
| F-23 | 同上 | S5 L106 | S5 含 `market_pool` | 移出；S5 只建订阅 | 同上 | P0 | 待回写 |
| F-24 | 同上 | S6 L119 | 依赖池/调度 | 标注依赖 FLT 池 | 同上 | P1 | 待回写 |
| F-25 | 同上 | §1 切片图/§2 | 无 FLT 池/资源切片 | 新增 **S1b（FLT 舰队资源与池基础）** | 同上 | P0 | 待回写 |
| F-26 | 同上 | §5 跨域表 L194–198 | 未列池表归属 | 增加 FLT 池/资源行 | 同上 | P1 | 待回写 |
| F-27 | `adr-drafts.md` | MKT-ADR-12 L103 | “Listing/Revision/Grant/Subscription/**Pool/Resource**/Session/… 归 MKT” | 改“Pool/Resource 归 FLT；MKT 只引用” | Architect | P1 | 待回写 |
| F-28 | 同上 | ADR-9 L133 | `ExecutionPool` 在自动化板块，未说明归属 | 加“FLT 定义；AUTO 消费” | 同上 | P1 | 待回写 |
| F-29 | 同上 | ADR-10 L147 | `DSHResource` 未标 Owner | 标 FLT | 同上 | P1 | 待回写 |
| F-30 | `module-impact-plans/mkt.md` | L16–17 | `ExecutionPool`/`DSHResource` 列为 MKT 新增 | 改“只读引用 FLT”；`market_pool` 不建 | Architect | P1 | 待回写 |
| F-31 | `architect-assignment.md` | L85 | 新增表清单未标归属 | 标 `execution_pool`/`resource_attestation` 归 FLT | Manager | P1 | 待回写 |
| F-32 | `docs/architecture/架构蓝图.md` | L128 | `AUTO["⑧ 自动化与调度<br/>Scheduler / ExecutionPool"]` | 加注“池定义归 FLT；AUTO 只调度”或移组件 | Manager + Human | P1 | 待回写（基线，需批准） |
| F-33 | 同上 | L187 | 板块关系矩阵 `自动化与调度 ⑧ … ExecutionPool` | 同上；依赖列加 FLT | 同上 | P1 | 待回写（基线） |
| F-34 | 同上 | L184 | “Action/kind 注册、**三 kind**” | 改“四类 kind（含 bulk-revoke，ADR-15）” | Manager | P1 | 待回写（基线） |
| F-35 | `docs/adr/0007-automation-scheduling-module.md` | 决策第 2 条 | 把 `ExecutionPool` 列入自动化板块 | **不改 ADR**；加 Manager 维护的“解释注”：AUTO 消费池，不拥有池定义/表 | Manager + Human | P1 | 待回写（需批准） |
| F-36 | `blueprint-v2.1-changes.md` | L61 §7.4.3 | 池定义未标 Owner | 加“FLT 定义；AUTO 消费” | Architect | P2 | 待回写 |
| F-37 | `execution-pool-and-dsh-registration.md` | §3.2/§6 | 未写“不物化”；缺 R-09～R-21 | 加 EP-INV-08～12；补 API | Architect（下一轮授权） | P0 | 待回写（契约本体） |
| F-38 | `scheduling-and-capacity.md` | §4.3/§5.1 | `reason` 单字符串；池容量 Σ 成员 | 改 `dispatchDecision` v1.1；容量限定句 | Architect（下一轮授权） | P0 | 待回写（契约本体） |

---

## 3. 精确补丁文本

> 以下为建议替换文本；行号基于 2026-11-12 读到的文件。回写时请以内容匹配（不盲改行号）。

### 3.1 `architecture-design-package.md`

**F-01 §5.1 L182**

现：

```text
| `ExecutionPool` | MKT | 标签/兼容/容量/租户；只调度满足 Assignment ready 的资源 |
```

改为：

```text
| `ExecutionPool` | **FLT** | 池定义/配置（标签/兼容/容量/租户/策略/候选）；AUTO 只读并调度；MKT 只引用 `poolId` |
```

**F-02 §5.1 L183**

现：

```text
| `DSHResource` | MKT/FLT | 注册+attestation+tenant 绑定；只有 REGISTERED 可见市场 |
```

改为：

```text
| `DSHResource` | **FLT** | 注册+attestation+tenant 绑定；SEC 只消费门禁事实；只有 REGISTERED 可见市场 |
```

**F-03 §5.3 L244**

现：

```text
| MKT Automation | Subscription/Pool/调度绑定/复核 | FLT/RUN/SEC | 任务执行 |
```

改为：

```text
| MKT Automation | Subscription/调度绑定/复核 | FLT（池/资源）/RUN/SEC | 池定义、任务执行 |
| FLT Pool | 池定义/配置/候选派生/容量事实 | FLT 资源/SEC | 调度评分、任务执行 |
| AUTO Dispatcher | 触发/去重/队列/评分/派发 | FLT（池/候选）/RUN | 池定义、执行 |
```

**F-04 §5.4 L268、L270（ER）**

删除：

```text
  MARKET_POOL ||--o{ MARKET_POOL_MEMBER : contains
  MARKET_DSH_RESOURCE }o--|| MARKET_POOL_MEMBER : member
```

替换为：

```text
  FLT_POOL ||--o{ FLT_DSH_RESOURCE : "候选派生（查询，不物化）"
```

> ER 只表达“池—资源”的**派生关系**；不画成员实体。

**F-05 §5.4 L283–284（表清单）**

现：

```text
| `market_pool` / `market_pool_member` | 执行池与成员 | `pool_id`；成员 `(pool_id, resource_id)` |
| `market_dsh_resource` | 资源注册/attestation/容量 | `resource_id`；`(tenant_id,node_id,runtime_instance_id)` |
```

改为：

```text
| `flt_pool` | 执行池定义/配置（FLT） | `pool_id`；`(tenant_id,status)`；GIN(`fleet_tags`)；`revision` |
| `flt_dsh_resource` | 资源注册/attestation/容量（FLT） | `resource_id`；`(tenant_id,node_id,runtime_instance_id)`；GIN(`fleet_tags`) |
| （不建） | 池成员表 | 成员关系由查询派生；任何 `*_pool_member*` 不得作为权威 |
```

**F-06 §5.2 L204、L208**

MKT 域：

```text
MKT[MKT 域<br/>Listing/Grant/Subscription/Pool/Session/Manifest/Lease/ToolGrant]
```

改为：

```text
MKT[MKT 域<br/>Listing/Grant/Subscription/Session/Manifest/Lease/ToolGrant]
```

FLT 域：

```text
FLT[FLT 域<br/>Node/RuntimeInstance/Assignment]
```

改为：

```text
FLT[FLT 域<br/>Node/RuntimeInstance/Assignment<br/>DSHResource/Pool/Attestation]
```

**F-07 §5.5 L308**

现：

```text
- Pool/Resource：`/pools*`、`/dsh/resources/*`（R-01～R-08）。
```

改为：

```text
- Pool/Resource：`/pools*`、`/dsh/resources/*`（R-01～R-21；**由 FLT 拥有，路径名不代表 MKT 所有权**）。
```

**F-08 §5.6 Event 线 L344–354**

把 `M->>M: 池候选+评分+容量` 改为：

```text
  M->>FLT: 取池候选（派生）
  M->>M: AUTO 评分 + 容量闸门
```

**F-09 §5.7 L371**

```text
| `mkt.pool.read/manage` | 运维/管理员 | Pool | 容量/标签 |
```

改为：

```text
| `mkt.pool.read/manage` | 运维/管理员 | Pool（FLT 拥有） | 容量/标签；路径名不代表 MKT 所有权 |
```

---

### 3.2 `tech-solution-v1.2-changes.md`

**F-10 §2.1 L33**

现：

```text
│  ├─ **MKT**（Listing/Grant/Subscription/Pool/Session/Manifest）    │
```

改为：

```text
│  ├─ **MKT**（Listing/Grant/Subscription/Session/Manifest）          │
│  ├─ **FLT**（DSHResource/Pool/Attestation；池定义与候选）             │
```

**F-11 §2.1 L35**

现：

```text
│  ├─ **DSH Resource Registry + Attestation**（资源身份/证明/门禁）   │
```

改为：

```text
│  ├─ **DSH Resource Registry + Attestation（FLT）**（资源身份/证明/门禁）│
```

**F-13 §3.2 L99**

删除整行：

```text
| `pool_member` | 池成员投影 | 标签匹配冗余 |
```

**F-14 §3.3 L115–116**

删除：

```text
  EXECUTION_POOL ||--o{ POOL_MEMBER : contains
  RESOURCE_ATTESTATION ||--o{ POOL_MEMBER : member
```

替换为：

```text
  EXECUTION_POOL ||--o{ RESOURCE_ATTESTATION : "候选派生（查询，不物化）"
```

**F-15 §3.4 L129–130**

现：

```text
| execution_pool | `market_pool` | — |
| resource_attestation | `market_dsh_resource` | 含 attestation 字段 |
```

改为：

```text
| execution_pool | `flt_pool` | FLT 拥有；不建 `market_pool` |
| resource_attestation | `flt_dsh_resource` | FLT 拥有；含 attestation 字段；不建 `market_dsh_resource` |
```

**F-16 §6 L202**

```text
| P17 执行池与调度策略 | ... | `GET/POST /api/v1/market/pools` ... |
```

加注：

```text
（路径沿用 `/market/pools`；池由 **FLT** 拥有，路径名不代表 MKT 所有权）
```

**F-17 §7 §8 L222**

```text
1. 对象：AutomationSubscription、ExecutionPool、TriggerDispatch、ReviewTask、TaskBinding。
```

改为：

```text
1. 对象：AutomationSubscription、TriggerDispatch、ReviewTask、TaskBinding（AUTO 消费）；ExecutionPool 由 **FLT** 定义/拥有。
```

---

### 3.3 `module-impact-plans/flt.md`

**F-18 L18**

现：

```text
| 池成员 | **新增** | 池按标签/兼容矩阵匹配资源（M-04）；`ExecutionPool` 表归 MKT，但资源数据源在 FLT |
```

改为：

```text
| 池成员/候选 | **新增（派生）** | 池按标签/兼容矩阵匹配资源（M-04）；`ExecutionPool`/`DSHResource` 表归 **FLT**；成员不物化；AUTO 只调度 |
```

**F-19 L15/L22**

L15 行末尾加“（Owner=FLT）”；L22 关键判断改为：

```text
**关键判断**：FLT 的 **Instance/Assignment 权威模型不变**；新增的是"资源注册与证明"（FLT 拥有）、"池定义/候选派生"（FLT 拥有），以及供 AUTO 消费的标签与容量数据。
```

**F-20 L30 FLT-EXT-03**

```text
| FLT-EXT-03 池候选查询契约 | 按 tenant/fleetTags/兼容/容量/Assignment ready 返回候选 + 状态原因（供 Dispatcher） | proposed |
```

改为：

```text
| FLT-EXT-03 池候选查询契约 | 按 C1–C9 返回 `member/eligible/checks[]/exclusionCodes[]`（`CAND_*`）+ `asOf`；不物化（见 `contract-rework/d5-pool-candidate-contract.md`） | proposed |
```

**F-21 L58 依赖**

```text
**依赖**：SEC（Principal/证书/信任库/审计）、MKT（池/订阅）、RUN（TaskRun 状态）、DSH Runtime（注册/复证实现）。
```

改为：

```text
**依赖**：SEC（Principal/证书/信任库/审计）、MKT（订阅引用池 `poolId`；MKT 不建池）、RUN（TaskRun 状态）、DSH Runtime（注册/复证实现）。
```

---

### 3.4 `implementation-slices.md`

**F-22 S2 L67**

现：

```text
| 范围 | `market_grant`、`market_org_position_projection`、`market_dsh_resource`（最小注册/门禁）、`/agent-grants*`、`/dsh/listings`、`/dsh/agents`、审批 kind `market-agent-grant`、Console P15/P16（授权管理）、DSH D01/D02、审计 |
```

改为：

```text
| 范围 | `market_grant`、`market_org_position_projection`、`/agent-grants*`、`/dsh/listings`、`/dsh/agents`、审批 kind `market-agent-grant`、Console P15/P16（授权管理）、DSH D01/D02、审计；**资源门禁只消费 FLT 的 `flt_dsh_resource`（S1b），不建资源表** |
```

**F-23 S5 L106**

现：

```text
| 范围 | `market_subscription`/`market_subscription_revision`/`market_pool`、`/automation-subscriptions*`、`/pools*`、审批 kind `market-automation-subscribe`、Console P16/P17、DSH D05（订阅状态）、审计 |
```

改为：

```text
| 范围 | `market_subscription`/`market_subscription_revision`、`/automation-subscriptions*`、审批 kind `market-automation-subscribe`、Console P16、DSH D05（订阅状态）、审计；**`/pools*` 由 FLT S1b 提供，MKT 只引用 `poolId`（软引用，不跨域 FK）** |
```

**F-24 S6 L119**

`范围` 末加：

```text
（依赖 S1b 的 `flt_pool`/`flt_dsh_resource`；不建池表）
```

**F-25 新增切片 S1b**（插在 S1 与 S2 之间）

```text
### S1b 舰队资源与池基础（FLT）

| 项 | 内容 |
|---|---|
| 目标 | DSH 资源注册/attestation/心跳 v2、执行池定义/配置/候选派生、matched-pools，供 S2 门禁与 S5/S6 调度消费 |
| 范围 | `flt_dsh_resource`/`flt_resource_attestation`/`flt_pool` 表与 Migration（additive）、R-09～R-21 API、候选派生与 `CAND_*` 原因码、revision/CAS、审计；**不建任何 `*_pool_member*`** |
| 契约依赖 | `contract-rework/d5-pool-candidate-contract.md`、`contract-rework/flt-read-apis-r09-r21.md`、`execution-pool-and-dsh-registration.md`、`scheduling-and-capacity.md` |
| 验收 | D5 不变量（EP-INV-08～12）通过；候选 `member/eligible` 分列；资源吊销/证明过期自动排除；prepared 管理面全量读 |
| 回滚 | feature flag `flt.resource.enabled`/`flt.pool.enabled`；表保留 |
| 风险 | 健康/心跳阈值未实测（OQ-FLT-05）；`DRAINING` 语义待定（OQ-FLT-03） |
```

**F-26 §5 跨域表 L194–198**

增加行：

```text
| FLT 池/资源表（`flt_pool`/`flt_dsh_resource`/`flt_resource_attestation`） | FLT | 池定义/候选/门禁事实；MKT/AUTO 只读 |
| 池成员表 | — | 不建；成员派生（EP-INV-08） |
```

---

### 3.5 `adr-drafts.md`

**F-27 MKT-ADR-12 L103**

现：

```text
- 决策（建议）：MKT 在治理面 PG 新增 `market_*` 表（additive，不改现有表）；Listing/Revision/Grant/Subscription/Pool/Resource/Session/Manifest/Lease/ToolGrant/Evidence 归 MKT；...
```

改为：

```text
- 决策（建议）：MKT 在治理面 PG 新增 `market_*` 表（additive，不改现有表）；Listing/Revision/Grant/Subscription/Session/Manifest/Lease/ToolGrant/Evidence 归 MKT；**Pool/DSHResource/Attestation 归 FLT**，MKT 只引用 `poolId`/门禁事实；...
```

**F-28 ADR-9 L133 决策 2**

```text
2. `ExecutionPool`（标签/兼容矩阵/容量/租户/策略）与容量口径；
```

改为：

```text
2. `ExecutionPool`（标签/兼容矩阵/容量/租户/策略）与容量口径；**池定义/表归 FLT**，AUTO 只消费候选；
```

**F-29 ADR-10 L147 决策 1**

```text
1. 新增 `DSHResource`（resourceId = tenant+node+instance）...
```

改为：

```text
1. 新增 `DSHResource`（resourceId = tenant+node+instance；**Owner=FLT**）...
```

---

### 3.6 `module-impact-plans/mkt.md`（联合校验未列，本次补充）

**F-30 L16–17**

现：

```text
| ExecutionPool | 新增 | 标签/兼容/容量/租户/策略；调度候选来源 |
| DSHResource | 新增（MKT/FLT 协同） | 注册/attestation/门禁；市场可见性 |
```

改为：

```text
| ExecutionPool | **只读引用** | 归 FLT；MKT 订阅只存 `poolId`，不复制池定义、不建 `market_pool` |
| DSHResource | **只读消费** | 归 FLT；MKT 只消费门禁事实；不建 `market_dsh_resource` |
```

---

### 3.7 `architect-assignment.md`

**F-31 L85**

现：

```text
- 数据模型新增表：`listing`、`listing_revision`、`usage_grant`、`automation_subscription`、`execution_pool`、`resource_attestation`、`session_manifest`、`lease`、`tool_grant`。
```

改为：

```text
- 数据模型新增表：`listing`、`listing_revision`、`usage_grant`、`automation_subscription`、`session_manifest`、`lease`、`tool_grant`（MKT）；`execution_pool`、`resource_attestation`（**FLT**）。
```

---

### 3.8 `docs/architecture/架构蓝图.md`（基线，需 Manager + Human）

**F-32 L128**

```text
AUTO["⑧ 自动化与调度<br/>Scheduler / ExecutionPool"]
```

改为：

```text
AUTO["⑧ 自动化与调度<br/>Scheduler（池定义/配置归 FLT）"]
```

或保留 `ExecutionPool` 但加注“FLT 定义、AUTO 调度”。二选一，需 Human/Manager 确认。

**F-33 L187**

```text
| 自动化与调度 ⑧ | MKT、舰队注册、运行台账、策略中心 | DSH 运行时 | Subscription/Scheduler/ExecutionPool |
```

改为：

```text
| 自动化与调度 ⑧ | MKT（订阅）、**FLT（池/资源）**、运行台账、策略中心 | DSH 运行时 | Subscription/Scheduler；**池定义归 FLT，AUTO 只调度** |
```

**F-34 L184**

```text
| SEC 审批/注册表 ④ | 策略中心 | MKT、自动化、运行台账 | Action/kind 注册、三 kind |
```

改为：

```text
| SEC 审批/注册表 ④ | 策略中心 | MKT、自动化、运行台账 | Action/kind 注册、**四类 kind（含 bulk-revoke，ADR-15）** |
```

---

### 3.9 `docs/adr/0007`（accepted，不回溯修改）

**F-35**：ADR-0007 决策第 2 条把 `ExecutionPool` 列入自动化板块。**不推翻**；由 Manager 在 ADR 索引或 Decision Log 增加解释注：

```text
解释注（2026-11-12，D1）：ADR-0007 中 ExecutionPool 指 AUTO 的调度对象；池定义/配置/候选与物理表归 FLT，AUTO 只读消费。ADR 正文不修改。
```

> 不得在 `docs/adr/0007` 正文直接改写并保持 `accepted`；需要 Human 批准的解释注/新 ADR 记录。

---

### 3.10 契约本体（下一轮授权后由 Architect 改）

**F-37 `execution-pool-and-dsh-registration.md`**

- §2 增加 `EP-INV-08`～`EP-INV-12`（见 `d5-pool-candidate-contract.md` §2）。
- §3.2 增加“成员不物化；任何表不得作为成员权威”。
- §6 增加 R-09～R-21（见 `flt-read-apis-r09-r21.md`）。
- §4.3 注册 challenge 改为两阶段（R-20）。
- §7 增加 `flt_pool`/`flt_dsh_resource`/`flt_resource_attestation` 物理名与归属说明。

**F-38 `scheduling-and-capacity.md`**

- §4.3 `dispatchDecision` 升级 v1.1。
- §5.1 增加容量限定句（池逻辑上限/展示口径；跨池不可相加；`resource.globalActiveRuns` 为扣减权威）。
- §4.1 C1–C9 与 `CAND_*` 对齐（注意原文误写 `D4`，统一为 `C7`）。

---

## 4. 不需要修改的（避免误伤）

| 对象 | 原因 |
|---|---|
| `docs/architecture/技术方案.md` §8 L292–293 | **唯一权威**，已写 FLT；保持不动 |
| `docs/adr/0008`（DSH 资源注册） | 决策未指定 Owner，但语义与 FLT 拥有不冲突；由 ADR-0007 解释注 + 本清单统一，不回溯改正文 |
| `docs/adr/0009`～`0012` | 不涉及池归属 |
| `execution-pool-and-dsh-registration.md` §3.1 对象定义 | 对象内容正确；只补“不物化/归属”注 |
| `pd-flt/*` | PD 已按 D1/D5 画；只需按 PD-03/04/05 做字段回写（不属本清单） |

---

## 5. 回写顺序建议

1. **先改契约本体**（F-37/F-38，Architect，需 Manager 授权下一轮）：否则文档回写没有依据。
2. **再改 Architect 包**（F-01～F-30）：`architecture-design-package` → `tech-solution-v1.2-changes` → `module-impact-plans/flt`+`mkt` → `implementation-slices` → `adr-drafts` → `architect-assignment`。
3. **最后改基线**（F-32～F-35，Manager + Human）：`架构蓝图` + ADR-0007 解释注 + ADR 索引。
4. **Migration 顺序**：FLT `flt_pool`/`flt_dsh_resource` 先于 MKT 订阅与 AUTO 调度；MKT Migration 禁止创建 `market_pool`/`market_pool_member`（见 `approval-migration-order.md` §5）。

---

## 6. 验证方法（回写后执行）

```bash
# 1) 不应再出现的错误归属/物化成员（期望 0 命中，历史审查记录除外）
rg -n "market_pool_member|pool_member|market_pool\b|market_dsh_resource" \
  .tasks/review/EAAGP-004-v2/architect docs/architecture

# 2) ExecutionPool 归属必须为 FLT（人工核对每条命中）
rg -n "ExecutionPool.*MKT|ExecutionPool \| MKT|ExecutionPool.*归 MKT" \
  .tasks/review/EAAGP-004-v2 docs/architecture

# 3) 三 kind 表述应更新为四类
rg -n "三 kind|三类审批 kind" docs/architecture .tasks/review/EAAGP-004-v2/architect

# 4) 技术方案 §8 仍为 FLT（权威未被误改）
rg -n "execution_pool.*归 \*\*FLT\*\*|market_pool_member.*动态派生" docs/architecture/技术方案.md
```

> 第 1 条允许命中：本清单、联合校验记录、`tech-solution-v1.2-changes.md` 的历史说明段落。回写完成后须逐条注明“已改/保留原因”。

---

## 7. 本轮发现的实际状态（与联合校验记录的差异）

| 项 | 联合校验记录 | 本轮实际读到 | 说明 |
|---|---|---|---|
| `tech-solution-v1.2-changes.md` §3.1 行 5/6 归属 | 写 MKT | **已写 FLT**（L78–79） | 可能已被部分回写；本清单标“已符合”，但仍需改 §2.1/§3.2/§3.3/§3.4 |
| `architecture-design-package.md` §5.4 | `market_pool_member` | 仍存在（L268/L270/L283） | 未回写 |
| `module-impact-plans/flt.md` L18 | 归 MKT | 仍为 MKT | 未回写 |
| `implementation-slices.md` S2/S5 | 含资源/池表 | 仍含 | 未回写 |
| `docs/architecture/架构蓝图.md` L184 | 三 kind | 仍为“三 kind” | 需随 ADR-15 更新 |
| `adr-drafts.md` MKT-ADR-12 | Pool/Resource 归 MKT | 仍为 MKT | 未回写 |

---

## 8. NOT RUN / 未执行

- 未修改任何文档（架构包、技术方案增补、影响方案、切片、ADR 草案、蓝图、ADR 正文）；未写 Migration；未删表。
- 未执行第 6 节验证命令（回写尚未发生）；未做 E1/E2/E3。
- 未 commit / push；未伪造 Human 确认。F-32～F-35 涉及已 accepted ADR/蓝图，必须 Human 批准。
