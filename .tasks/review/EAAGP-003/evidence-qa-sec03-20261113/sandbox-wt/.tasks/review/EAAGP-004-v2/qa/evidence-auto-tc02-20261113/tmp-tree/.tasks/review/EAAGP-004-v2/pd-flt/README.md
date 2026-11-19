# FLT 模块设计包 — DSH 资源 / attestation / 执行池 / 健康

- 任务：**T4-FLT**（`.tasks/approved/T4-FLT/task-order.md`）
- 设计范围：DSH 资源注册、attestation（证明）、执行池（标签/容量/兼容矩阵）、健康/可用性、市场门禁
- 主责：Product Designer Agent（FLT 模块）；流程负责人：Manager Agent
- 依据：[执行池与 DSH 资源注册/门禁契约](../architect/execution-pool-and-dsh-registration.md)、[详细方案设计 v3.2](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md)、[设计协作规范](../../../../docs/collaboration/06-DESIGN-COLLABORATION.md)、[文档体系与变更管理](../../../../docs/架构文档体系与变更管理.md)
- 上游 IA 中的落位：**P17 执行池与调度策略**、**P21 资源与执行器（FLT 切片）**；本包展开为 10 个落地页面（见 [information-architecture](./information-architecture.md)）

> **状态：`proposed` / DRAFT（设计基线未冻结）**
> **2026-11-13 实测落地（TC-FLT-01/02 + 容量 + D 组页面卡）**：工具事件实时上报/落盘（区分未调用/已调用结果未知/完成）、取消通道服务身份（MANUAL/SAFETY_POLICY）、按 300MB/任务与节点 16 并发约束；入口与深链清单落盘；既有 Node/Assignment/TaskRun 仅扩展入口不重绘，节点页预留容量展示位。见 [tc-flt-2026-11-13.md](./tc-flt-2026-11-13.md)、[entry-deeplink-catalog.md](./entry-deeplink-catalog.md)。
> **2026-11-12 二轮定点返工已落地（FLT-R1～R5）**：B7 三分法（SECURITY_FAILURE 立即终止 / TIMELINESS_EXPIRY 只阻断新任务 + Lease TTL）、B8 吊销 202 REQUESTED + 事件号 + SEC 双人复核/SoD + break-glass 24h、P11 池排队语义（PAUSED 冻结 TTL / DRAINING·CLOSED REJECTED / 运行中不终止）、A5 心跳 sessionLeases 只读交叉校验、N4 信任根归 SEC。依据 [remaining-blockers.md §5.4](../architect/contract-rework/second-round/remaining-blockers.md) 与 [P11](../architect/contract-rework/final-round/p11-pool-queue-semantics.md)/[B7](../architect/contract-rework/b4-b7-b8/attestation-expiry-semantics.md)/[B8](../architect/contract-rework/b4-b7-b8/trust-root-contract.md)。
> **2026-11-12 首轮返工（B4/D5/P06/P0-7/A1-A4）同样已落地**：`dispatchableNow` + 「成员理论槽位（共享）」 + P09 去重全局摘要；member/eligible 与 `CAND_*`/`SHR_*` 分离；合规 informational（H-F）；API 级 E2；池唯一写入口=FLT。依据 [adopted-decisions.md](../decisions/adopted-decisions.md) 与 [flt-rework-task.md](./flt-rework-task.md)。
> 定位决策 **FLT-D1～FLT-D5**（原 D1–D5 重编号）已入 Decision Log；本包**未经 Human 签批冻结**，不构成开发授权；不得据此进入实现，也不得表述为“Human 已确认”。设计基线须按 [设计协作规范 §4 阶段五](../../../../docs/collaboration/06-DESIGN-COLLABORATION.md) 由 Human 冻结后，才能被 T5 实施引用。

## 1. 交付清单

| # | 交付物 | 文件 | 说明 |
|---|---|---|---|
| 0 | 系统位置 / 集成核对（设计前置） | [integration-context.md](./integration-context.md) | 板块位置、上下游集成、4 条核心流程、池↔资源关系、D1–D5 已确认决策（2026-11-12） |
| 0b | **功能点清单（四组）** | [functional-points.md](./functional-points.md) | 资源 17 + 证明 15 + 池 20 + 门禁 8 + 跨组 4 = **64 项**；功能点/操作/字段/API/状态/验收映射 |
| 0c | **重点评审清单** | [review-focus.md](./review-focus.md) | P0 7 项 / P1 6 项、按角色评审、建议走查顺序与冻结门禁 |
| 0d | **评审议程 / 表决表** | [review-agenda.md](./review-agenda.md) | P0 七项逐项：决策点/假设/选项/决策人/返工影响/结论栏/冻结条件；附 OQ 关闭清单与结论汇总表 |
| 0e | **TC-FLT-01/02 + 容量约束认领** | [tc-flt-2026-11-13.md](./tc-flt-2026-11-13.md) | 工具事件实时上报/落盘、取消通道服务身份、300MB/任务与节点 16 并发；含 E2 验收与 NOT RUN |
| 0f | **入口与深链清单（D 组）** | [entry-deeplink-catalog.md](./entry-deeplink-catalog.md) | 双入口同页、FLT↔既有 Node/Assignment/TaskRun 深链、节点页容量展示位（不重绘） |
| 1 | 交付索引与边界声明 | [README.md](./README.md) | 本文件 |
| 2 | 页面清单 / 信息架构 | [information-architecture.md](./information-architecture.md) | 10 个产品页面、导航落位、角色-能力矩阵、跨模块边界 |
| 3 | Wireframe | [wireframe.md](./wireframe.md) | 10 页线框 + 关键状态线框 |
| 4 | 高保真 UI | [high-fidelity-ui.md](./high-fidelity-ui.md) | 26 张实机截图说明 + 设计语言 + 组件规范 |
| 5 | 可交互原型 | [interactive-prototype.md](./interactive-prototype.md) + [prototype/flt-prototype.html](./prototype/flt-prototype.html) | **单文件 HTML**，11 个视图（10 产品页 + 自检）、可切换状态/身份、`?shot=` 截图模式 |
| 6 | 页面状态矩阵 | [ui-state-matrix.md](./ui-state-matrix.md) | 10 页 × 8 类通用状态 + FLT 专有状态 |
| 7 | Design Handoff | [design-handoff.md](./design-handoff.md) | 页面→读模型→API/权限/幂等/审计，标 `PROPOSED_GAP` |
| 8 | 截图证据 | [screenshot-evidence.md](./screenshot-evidence.md) + [assets/](./assets/) | 26 张 1440×900 实机渲染截图 + 可复现命令 |
| 9 | 开放问题 / NOT RUN | [open-questions.md](./open-questions.md) | 12 项待确认 + 未执行项 |

**数量**：产品页面 **10** 个（另有 1 个原型自检页）；高保真截图 **25** 张；原型逻辑自检 **25/25 PASS**（仅原型逻辑，非后端/验收证据）。AC-1/2/3 证据统一改为 **API 级 E2**（UI 截图不作 AC 证据）。

## 2. 页面总览

| ID | 页面 | 路由（建议） | 主要角色 | 一句话 |
|---|---|---|---|---|
| FLT-P01 | 执行池列表（P17 入口） | `/market/pools` | 平台运维、审计员（只读） | 池/标签/容量/排队/健康一屏判断 |
| FLT-P02 | 执行池详情 | `/market/pools/{poolId}` | 平台运维、审计员 | 容量/策略/成员/审计，可暂停/排空 |
| FLT-P03 | 池成员与候选匹配 | `/market/pools/{poolId}/members` | 平台运维 | 逐条件展示 MEMBER / EXCLUDED 原因码 |
| FLT-P04 | 执行池新建/编辑向导 | `/market/pools/new` | 平台运维 | 6 步：基本信息→标签租户→兼容→容量→策略→预检 |
| FLT-P05 | DSH 资源列表（P21-FLT） | `/market/resources` | 运维、安全、审计 | 注册/证明/健康/容量/接单 |
| FLT-P06 | DSH 资源详情 | `/market/resources/{resourceId}` | 运维、安全、审计 | 门禁判定、身份绑定、证明证据、复证历史 |
| FLT-P07 | 资源注册向导 | `/market/resources/register` | 运维、安全 | enrollment token→挑战响应→声明→校验结果 |
| FLT-P08 | 资源生命周期与证明 | `/market/resources/{resourceId}/lifecycle` | 运维、安全 | 复证/轮换/暂停/吊销及级联影响 |
| FLT-P09 | 舰队健康与可用性 | `/market/fleet-health` | 运维、审计 | 注册/证明/心跳/容量四条独立事实 + 活跃告警 |
| FLT-P10 | 资源门禁与拒绝审计 | `/market/resource-gate` | 运维、安全、审计 | 门禁链、未注册空目录语义（AC-1）、拒绝事件 |
| FLT-P11 | 原型自检 | `#selftest` | 评审者 | 22 条原型逻辑断言，**不是**验收证据 |

## 3. 评审入口（建议顺序）

1. 直接打开 [`prototype/flt-prototype.html`](./prototype/flt-prototype.html)（`file://` 可用；无外部依赖）。
2. 右上角切换身份（平台运维 / 安全管理员 / 审计员 / 业务用户），右下角「状态模拟」切换 8 类状态 + 无容量。
3. 走查路径：执行池 → 池详情 → 候选匹配 → DSH 资源 → 资源详情（证明过期/不可达）→ 注册向导（挑战失败）→ 生命周期（吊销确认）→ 健康（无容量）→ 门禁（拒绝审计）→ 自检。
4. 逐页对照 [high-fidelity-ui.md](./high-fidelity-ui.md) 的 26 张截图，评价评审点一/二/三。

## 4. 三条关键设计结论（供 Human 评审）

1. **门禁先于体验**：未注册/暂停/吊销/证明过期资源的市场可见性严格按 PR-28 处理——列表空、动作 403、不泄露目录（[截图 11、13、21](./screenshot-evidence.md)）。这是 AC-1/AC-2 的界面证据。
2. **四条事实分开表达**：`注册状态`、`attestation 有效期`、`心跳/收敛`、`容量/排队` 在列表、详情、健康页分别显示，禁止用单一“绿色=正常”汇总；容量只作调度输入，不作 ready 证据（EP-INV-04/05）。
3. **池是逻辑容量单元，不绑定客户端**：成员判定为 AND 链（租户→注册→证明→标签→兼容→健康），被排除资源保留原因码，不静默过滤（EP-INV-01/06，PR-29）。

## 5. 边界声明（严格遵循）

- 只做设计：**未写任何生产代码、Migration、API、注册表**；未 commit / push。
- 只写本目录与 `docs/` 引用：未修改其他模块 PD / Architect / Manager / Task Order 文件。
- 原型与截图使用**演示数据**，不代表后端事实、真实 mTLS、真实验签或企业环境；不得作为验收结论。
- 设计基线**未冻结**；本包所有页面均为 `proposed`，待 Human 评审点一（页面结构）、点二（高保真）、点三（交互）确认。
- 未覆盖项与开放问题见 [open-questions.md](./open-questions.md)；未执行项统一标 `NOT RUN`。

## 6. 与其他模块的边界

| 模块 | 本包不做 | 对接点 |
|---|---|---|
| MKT | 市场目录/Listing 可见性、DSH 客户端“未注册资源”提示页 | 资源门禁语义由本包定义，DSH 侧展示由 MKT/DELIV 设计 |
| AUTO | 订阅、调度器评分、运行监控、复核 | 池作为订阅的 `poolSelector` 目标；调度决策在 P18 |
| DELIV | 会话装载/Ready/Lease/ToolGrant | 资源 attestation 是会话门禁输入之一 |
| SEC | Principal/Decision 权威、密钥信任库、合规硬门禁 | 资源 Principal、Action 注册、吊销权限 |
| GW | 工具注册/三模式/ToolGrant | 池兼容矩阵中的工具命名空间仅做候选过滤 |

## 7. NOT RUN 摘要

- 未实现/未联调：DSHResource 表/API、attestation 挑战响应、ExecutionPool API、调度器、审计落库。
- 未验证：真实 mTLS、Ed25519 验签、nonce 防重放、证书轮换/吊销级联。
- 未完成：Human 三评审点、设计基线冻结、QA 可测试性复核、1024px 以下响应式与跨浏览器。
- 全部未执行项见 [open-questions.md §3](./open-questions.md)。
