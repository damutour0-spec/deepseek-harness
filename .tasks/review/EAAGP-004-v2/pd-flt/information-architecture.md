# Information Architecture — FLT 模块（DSH 资源 / attestation / 执行池 / 健康）

- 文档状态：`proposed`（待 Human 评审点一）
- 上游：[README](./README.md)、[执行池与 DSH 资源注册/门禁契约](../architect/execution-pool-and-dsh-registration.md)、[平台 IA P17/P21](../information-architecture.md)
- 说明：本包不另造一套导航，而是在既有控制台工作区中**落位与展开**；最终归属（「运行中心」vs「Agent 市场」）列为 OQ-FLT-01，由 Human/Manager 决定。

## 1. 设计目标与信息组织原则

FLT 模块的用户问题是三个连续问题：

1. **这台 DSH 还能不能被信任？**（注册状态 / attestation / 心跳 / drift）
2. **它能不能被调度？**（是否满足池的标签、兼容、租户、健康条件）
3. **池还能不能接新任务？**（容量、排队、预留、无容量策略）

因此信息组织遵循：

| # | 原则 | 界面落点 |
|---|---|---|
| 1 | **门禁事实与运行事实分开**：registered ≠ ready ≠ 可接单（ADR-0005） | 资源详情分「门禁判定」「身份绑定」「Assignment/接单」三块 |
| 2 | **证明是一个会过期的证据**，不是永久属性 | 所有资源展示 `attestation` 剩余时间；≤2h 标临期，≤0 标过期并 fail-closed |
| 3 | **池成员判定必须可解释** | 候选页逐条件显示 PASS/FAIL 与原因码（`SHR_*`），不静默过滤 |
| 4 | **容量不足必须可见** | 池/健康页展示排队与 `EVT_NO_CAPACITY`，不静默丢弃（PR-29） |
| 5 | **危险操作弱化但明确** | 暂停/吊销/轮换走二次确认，列出级联影响 |
| 6 | **未知不是 0，失败不是空** | UNKNOWN/STALE/ERROR 三套独立表达（见 [ui-state-matrix](./ui-state-matrix.md)） |

## 2. 导航落位（建议）

### 2.1 收敛方案（本包采用）

在既有「运行中心 / RUNTIME OPERATIONS」工作区内新增二级组 **「舰队与资源」（FLT · FLEET & RESOURCES）**，承载 10 个页面；同时对既有 IA 的 P17/P21 保留追溯：

| 既有 IA 入口 | FLT 展开页面 | 说明 |
|---|---|---|
| P17 执行池与调度策略（`/market/pools`） | FLT-P01 ~ FLT-P04 | P17 列表即 FLT-P01，详情/候选/向导为本包展开 |
| P21 资源与执行器（FLT 切片） | FLT-P05 ~ FLT-P08 | 本包只做 **DSHResource/attestation**；Role/Skill/KB 注册与装载诊断属 AST/DELIV，不在本包 |
| P18 运行监控 / 审计 | FLT-P09、FLT-P10 | 健康页提供容量/可用性摘要（运行明细在 P18）；门禁拒绝事件属审计视图 |

> **D2 已确认（Lead 2026-11-12）：双入口同页**——运行中心为主入口；Agent 市场/订阅页深链到同一页面（`?poolId=`）。本包导航仍以「运行中心 · 舰队与资源」呈现，便于运维日常使用。入口与深链清单见 [entry-deeplink-catalog.md](./entry-deeplink-catalog.md)；既有 Node/Assignment/TaskRun 只扩展入口，不重绘。

### 2.2 页面层级

```text
EAAGP 治理控制台
└─ 运行中心（RUNTIME OPERATIONS）
   └─ 舰队与资源（FLT）
      ├─ 执行池与调度策略 (FLT-P01)  ─┬→ 执行池详情 (FLT-P02) ─┬→ 池成员与候选匹配 (FLT-P03)
      │                               │                        └→ 池审计（P02 Tab）
      │                               └→ 新建/编辑执行池 (FLT-P04, 6 步)
      ├─ DSH 资源 (FLT-P05) ──────────┬→ 资源详情 (FLT-P06) ────┬→ 生命周期与证明 (FLT-P08)
      │                               │                         └→ 证明历史/合规/Assignment/审计（P06 Tab）
      │                               └→ 注册 DSH 资源 (FLT-P07, 4 步)
      ├─ 舰队健康与可用性 (FLT-P09) ──→ 资源详情 / 门禁审计 / 执行池详情（下钻）
      └─ 资源门禁与拒绝审计 (FLT-P10) ─→ 资源详情 / 错误码说明
```

## 3. 页面清单（IA 明细）

| ID | 页面/区域 | 端 | 路由（建议） | 页面目的 | 首屏必须回答 | 入口 | 主要下钻 |
|---|---|---|---|---|---|---|---|
| FLT-P01 | 执行池列表 | 管理后台 | `/market/pools` | 选择/巡检池 | 哪些池在调度、容量与告警如何 | 运行中心二级导航 / 订阅页深链 | P02、P03、P04 |
| FLT-P02 | 执行池详情 | 管理后台 | `/market/pools/{poolId}` | 判断池能否接单、改策略 | 容量/排队/成员/策略/审计 | P01 行 | P03、P08（成员资源） |
| FLT-P03 | 池成员与候选匹配 | 管理后台 | `/market/pools/{poolId}/members` | 解释“为什么是/不是成员” | 哪些资源通过、哪些被排除、原因码 | P02「候选与匹配」 | 资源详情 |
| FLT-P04 | 执行池新建/编辑 | 管理后台 | `/market/pools/new`、`/pools/{id}/edit` | 创建/变更池 | 标签/租户/兼容/容量/策略是否合法 | P01「新建执行池」 | 预检 → 提交 |
| FLT-P05 | DSH 资源列表 | 管理后台 | `/market/resources` | 巡检资源注册/证明/健康 | 哪些资源市场可用、哪些过期/不可达 | 运行中心二级导航 | P06、P07 |
| FLT-P06 | DSH 资源详情 | 管理后台 | `/market/resources/{resourceId}` | 判断单个资源是否可信可调度 | 门禁是否通过、绑定是否一致、证据是否有效、**匹配哪些池** | P05 行 / 健康页 / 告警 | P08、P07（复证）、P03（匹配池候选） |
| FLT-P07 | 资源注册向导 | 管理后台 | `/market/resources/register` | 发起注册/挑战/声明 | 注册到哪一步、失败原因是什么 | P05「注册 DSH 资源」 | 结果 → 资源详情 |
| FLT-P08 | 资源生命周期与证明 | 管理后台 | `/market/resources/{resourceId}/lifecycle` | 复证/轮换/暂停/吊销 | 证明何时到期、吊销影响什么 | P06「生命周期」 | 资源详情 / 审计 |
| FLT-P09 | 舰队健康与可用性 | 管理后台 | `/market/fleet-health` | 运维总览 | 当前有哪些不可用/告警、容量是否够 | 二级导航 / P01/P05 深链 | 资源详情、门禁、池详情 |
| FLT-P10 | 资源门禁与拒绝审计 | 管理后台 | `/market/resource-gate` | 解释门禁规则与拒绝事实 | 为什么被拒绝、未注册为何空目录 | 二级导航 / P09「门禁与拒绝审计」 | 资源详情 |
| FLT-P11 | 原型自检 | 原型工具 | `#selftest` | 评审可复现性 | 原型逻辑是否自洽 | 二级导航「原型自检」 | —（非产品页面） |

## 4. 角色与能力（界面投影）

> 能力名与 Action 以 Architect 契约为建议，最终由 SEC Principal/Decision v2 注册；前端**不推断权限**，只展示服务端能力投影。

| 页面 | 所需能力 | 平台运维 | 安全管理员 | 审计员 | 业务用户 |
|---|---|---|---|---|---|
| FLT-P01/P02/P03 | `mkt.pool.read` | ✅ 读写 | ✅ 只读（按钮禁用） | ✅ 只读 | ❌ 403 |
| FLT-P04 | `mkt.pool.manage` | ✅ | ❌ 403 | ❌ 403 | ❌ 403 |
| FLT-P05/P06 | `mkt.resource.read` | ✅ | ✅ | ✅ | ❌ 403 |
| FLT-P07 | `dsh.resource.register` | ✅ | ✅ | ❌ 403 | ❌ 403 |
| FLT-P08 | `mkt.resource.manage`（轮换）/ `mkt.resource.suspend` / `mkt.resource.revoke.request`（审批 `sec.resource.revoke.approve`） | ✅ | ✅ | ❌ 403（只读可看详情） | ❌ 403 |
| FLT-P09 | `mkt.resource.read` | ✅ | ✅ | ✅ | ❌ 403 |
| FLT-P10 | `mkt.resource.read`（+ 审计读） | ✅ | ✅ | ✅ | ❌ 403 |

**职责分离建议**：安全管理员可暂停/吊销，但不建议同时拥有 `mkt.pool.manage`（避免同一人既放宽池又处理安全事件）；该建议列入 OQ-FLT-07。

## 5. 页面间数据与状态传递

| 来源 | 目标 | 传递 | 规则 |
|---|---|---|---|
| P01 池行 | P02 | `poolId` | 只读对象引用；详情以服务端最新 revision 为准 |
| P02「候选与匹配」 | P03 | `poolId` | 候选判定实时计算，不使用列表缓存 |
| P04 预检 | P01 | 新池 `poolId` | 创建后回列表并提示「ACTIVE 但可能无候选」 |
| P05 资源行 | P06 | `resourceId` | 详情重新读取 attestation/心跳，不复用列表快照 |
| P06「生命周期」 | P08 | `resourceId` | 复证/轮换/吊销后返回详情需刷新 |
| P07 注册结果 | P06 | `resourceId` | 注册成功 ≠ ready ≠ 可接单；结果页明确提示 |
| P06「匹配的池」 | P03 | `poolId` | 反查为动态派生（不物化），仅用于解释“为什么被/没被某个池使用”，不构成调度承诺 |
| P09 告警行 | P06/P10 | `resourceId` / 事件过滤 | 告警跳转到对应对象或门禁事件 |
| P10 事件行 | P06 | `resourceId` | 已吊销/不可达资源仍可查看历史证据（只读） |

## 6. 跨模块边界（IA 级）

| 边界 | 本包页面 | 不做的事 | 对应模块 |
|---|---|---|---|
| 市场目录 | P05/P06 只表达“该资源是否被允许看到市场” | 不展示 Listing/Agent 目录本身 | MKT（D01） |
| 订阅/调度 | P01/P02 只展示池配置与容量事实 | 不做订阅创建、调度评分、运行监控、复核 | AUTO（P16/P18/P19） |
| 会话装载 | 资源证明作为会话门禁输入 | 不做 SessionManifest/Ready/Lease/ToolGrant 页面 | DELIV（P22/D03a） |
| 工具注册 | 池兼容矩阵只过滤工具命名空间 | 不做工具注册/三模式/参数约束 | GW（P20） |
| 授权 | 只读展示资源 tenant 绑定 | 不做 UsageGrant、组织岗位、审批 | SEC（P15/P10） |
| 资产注册 | P21 只做 DSHResource | 不做 Role/Skill/KB/Model/Memory 注册 | AST/RBR/EVA |

## 7. 评审要点（对应 Human 三评审点）

| 评审点 | 本 IA 的回答 | 可走查页面 |
|---|---|---|
| 一、页面结构：入口是否合理、层级是否清晰、路径是否过长 | 二级入口 4 个（池/资源/健康/门禁）；池列表→详情→候选 3 次点击；资源列表→详情 2 次；注册 4 步 | P01→P02→P03；P05→P06 |
| 二、高保真：信息是否清晰、主操作是否易找 | 每页唯一深色主按钮；状态三重编码；digest 与对象 ID 成对；危险操作红色描边 | 全部 26 张截图 |
| 三、交互：是否符合业务习惯、结果是否明确、异常是否有反馈 | 状态矩阵 8 类 + 无容量；提交单飞/复证/吊销均二次确认；失败展示原因码 + requestId | [ui-state-matrix](./ui-state-matrix.md)、原型右下角状态模拟 |
