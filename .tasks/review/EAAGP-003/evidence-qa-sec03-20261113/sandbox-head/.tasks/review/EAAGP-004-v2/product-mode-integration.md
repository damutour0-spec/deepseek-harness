# 任务执行模式与 DSH 集成 — 产品定位调整记录

- 文档状态：DRAFT（阶段二增量设计；**Human 已确认**，见 [decision-log](./decision-log.md)；未冻结设计基线）
- 适用任务：EAAGP-004-v2（Enterprise Agent Marketplace）
- 主责：Product Designer Agent；流程负责人：Manager Agent
- 效力：本文件**扩展并部分取代** [business-flow](./business-flow.md) 的单链路假设、[functional-spec](./functional-spec.md) 的获取/安装语义、[information-architecture](./information-architecture.md) 的控制台单端 IA，以及 [design-handoff](./design-handoff.md) 的 `market-install` 审批模型。冲突时以本文件为准，并需 Manager 更新 Decision Log 与 BRB。
- 依据：[BRB](./business-requirement-brief.md)、[REQ-MKT](../../../docs/requirements/REQ-MKT-enterprise-agent-marketplace.md)、EAAGP-HAS §4/§6

## 1. 定位调整（一句话）

Marketplace 从“**在控制台里获取并安装岗位**”的单链路，调整为：

> **治理面（管理后台）负责上架、审核、授权/订阅审批、执行池与策略、终止与审计；消费面（DSH）负责发现、申请、会话式使用和自动化结果消费。两类使用权并存：会话使用权（UsageGrant）与自动化订阅权（AutomationSubscription）。**

- **Session-driven**：授权到组织岗位，长期有效；用户在自己（已注册）的 DSH 资源上随时启动会话任务；治理后台不绑定具体 DSH 客户端。
- **Event-driven**：订阅 + 执行池/标签；后台按事件/定时创建 Task，按负载动态调度到 DSH 舰队执行；治理后台绑定池/标签而非单客户端。

## 2. Product Designer 提议的决策（待 Human 确认）

| 编号 | 决策 | 结论 | 对设计的影响 |
|---|---|---|---|
| M-01 | 两类都做 | Session + Event 同时纳入一期；Event 的“后台创建 Task→绑定 DSH→运行”链路已通，复用；Session 与原设计**合并公共域、解耦授权/审批/就绪语义** | 对象模型、审批、IA、Demo 全部调整 |
| M-02 | 能力裁剪 + 授权主体 | 授权允许在 RolePackage 声明范围内**裁剪** Skill/Tool/上下文/数据范围（只减不增）；Session 授权主体为**组织岗位**；**长期有效**（默认到期前持续，撤销即失效） | UsageGrant 模型；DSH 只暴露被授予的能力子集 |
| M-03 | 无 per-user 安装 + DSH 门禁 | Session **不伪造 per-user 安装**；保留池级部署/可用性记录；**只有已注册的 DSH 资源**才能看到对应企业 Agent 市场清单 | 取消 Session 的 InstallSnapshot/ready 语义；DSH 目录增加资源注册校验 |
| M-04 | Event 绑定粒度 | 执行池/标签；按舰队负载动态分配；不绑定单客户端 | AutomationSubscription + 调度策略/容量 |
| M-05 | 审批 kind 分开 | `market-agent-grant`（会话授权）与 `market-automation-subscribe`（自动化订阅）分开；上架审核仍 `market-listing-review` | SEC 审批 kind、队列、审计事件拆分 |
| M-06 | 高风险自动化人工复核 | 在 PDP/PEP 重点考虑；按风险分级进入人工复核后才允许最终生效 | TaskRun/自动化结果新增“待复核”阶段与状态 |
| M-07 | 运行中任务遇撤权/停用 | **立即终止**（不再允许新工具调用，按安全点结束当前调用并标记终止；已完成事实不改写） | 撤权/停用策略与 UI 状态调整；与 BRB-R6 现有措辞冲突，需更新 BRB |

> 记录人：Product Designer；状态：**PROPOSED（待 Human 确认）**。未获 Human 确认前，不得作为已批准决策写入 Decision Log。

## 3. 两种模式对照

| 维度 | Session-driven（会话使用权） | Event-driven（自动化订阅权） |
|---|---|---|
| 发起者 | 用户（组织岗位成员） | 定时器 / API / 监控事件 / 数据到达 |
| 治理对象 | `UsageGrant`：岗位版本 + 组织岗位集合 + 能力裁剪 + 数据范围 + 执行环境约束 | `AutomationSubscription`：岗位版本 + 触发器 + 任务模板 + 执行池/标签 + 调度/配额 + 输出 + 失败/复核策略 |
| 审批 kind | `market-agent-grant` | `market-automation-subscribe` |
| 授权对象 | 组织岗位（人员通过岗位归属继承；离岗自动失去访问） | 订阅主体（业务负责人/部门），执行由系统身份完成 |
| 有效期 | 长期有效，撤销/岗位失效即终止 | 订阅有效期 + 触发器有效期；停用/到期终止 |
| 就绪语义 | 授权生效 + 池级部署可用 + 至少一个合规已注册 DSH 资源可用 | 订阅生效 + 执行池有容量/调度可用 |
| 是否 per-user 安装 | **否**；不产生用户级快照 | 否；池级部署 + Task/TaskRun |
| 后台是否绑定客户端 | 否（只约束执行环境范围） | 绑定池/标签，按负载调度 |
| DSH 表现 | 「我的岗位」→ 启动任务 → 会话 | 「自动化」→ 订阅状态/运行历史/待复核 |
| 终止行为 | 撤销授权 → 运行中会话任务立即终止 | 停用订阅 → 运行中事件任务立即终止 |

## 4. 合并与解耦

### 4.1 合并（共享，不重复建设）

- Listing / ListingRevision、目录检索、来源证据（RolePackage/Release/Evaluation）。
- SEC 审批基础设施（申请、决策、职责分离、时效、nonce、审计）。
- 能力模型（Skill/Tool/上下文/数据范围）与能力裁剪。
- 风险分级、人工复核、撤权/终止、审计串链。
- DSH 企业 Agent 市场与“我的申请/我的岗位”入口。

### 4.2 解耦（必须区分）

| 维度 | Session | Event |
|---|---|---|
| 授权对象 | UsageGrant | AutomationSubscription |
| 审批 kind | market-agent-grant | market-automation-subscribe |
| 就绪证明 | 池级部署 + 资源可用性 | 订阅生效 + 池容量/调度 |
| 安装快照 | **不产生 per-user InstallSnapshot** | 不产生 per-user；Task/TaskRun 由后台创建 |
| 执行入口 | DSH 用户启动 | 调度器/触发器 |
| 终止对象 | Grant 撤销 → 会话终止 | Subscription 停用 → 任务终止 |
| 页面 | DSH 市场/我的岗位/会话 | 控制台订阅/池/运行监控 + DSH 自动化结果 |

### 4.3 原单链路的去向

原“申请 → 审批 → InstallSnapshot → Assignment ready → 使用”的链路**保留为 Event/池级部署参考**，但不再作为所有使用权的唯一路径；`market-install` 由两类新 kind 取代（退役与历史兼容见 OQ-31）。

## 5. 对象与字段增补（产品级）

### 5.1 ListingRevision 增补

| 字段 | 说明 |
|---|---|
| `executionModes` | `SESSION` / `EVENT` / `BOTH`；决定详情页入口与申请类型 |
| `capabilityManifest` | 该版本可提供的 Skill/Tool/上下文/数据范围最大集合（来自 RolePackage，只读） |
| `runtimeRequirements` | Runtime/节点能力、最低版本、兼容约束 |
| `automationSpec` | Event 模式所需：触发类型、输入/输出契约、建议并发/时长、是否需要人工复核 |
| `riskProfile` | 风险等级与高风险动作声明（供 PDP 复核策略） |

### 5.2 UsageGrant（Session）

`grantId`、`tenantId`、`listingId/listingRevision`、`orgPositionIds[]`（授权主体）、`allowedCapabilities{skills,tools,contexts,dataScopes}`（必须是 capabilityManifest 子集）、`environmentConstraints{tenant,fleetTags,registeredResourceRequired}`、`status(ACTIVE/REVOKED/EXPIRED)`、`effectiveAt`、`revokedAt/revokedBy/reason`、`approvalId`、`auditRefs`。默认长期有效；组织岗位失效或撤权即终止。

### 5.3 AutomationSubscription（Event）

`subscriptionId`、`listingRevision`、`trigger{type: SCHEDULE/API/MONITOR_EVENT/DATA_ARRIVAL, config, dedupKey}`、`taskTemplate{inputMapping, instructions, output}`、`poolSelector{poolId|fleetTags}`、`dispatchPolicy{loadBalancing, priority, maxConcurrency, timeout}`、`quotas`、`outputTarget`、`failurePolicy{retry, deadLetter, alert}`、`reviewPolicy{requiresHumanReview, reviewer, sla}`、`status(DRAFT/PENDING_APPROVAL/ACTIVE/PAUSED/STOPPED/EXPIRED)`、`approvalId`。

### 5.4 执行池与任务

- `ExecutionPool`：`poolId`、`fleetTags`、兼容矩阵、容量/负载、允许租户、调度策略。
- `Task.mode = SESSION | EVENT`，均绑定固定 `rolePackage/release/contentDigest`、`grantId` 或 `subscriptionId`、数据范围。
- `TaskRun` 增补：`triggerRef`、`dispatchDecision`、`reviewState(PENDING/APPROVED/REJECTED)`、`termination{requestedAt, terminatedAt, safePoint, partialOutput}`。

## 6. 两条端到端流程（产品级）

### 6.1 Session 线

1. 发布方上架，审核方通过（`market-listing-review`）——与既有流程一致。
2. 业务用户在 DSH（**已注册资源**）看到企业 Agent 市场（按租户/岗位/授权过滤）。
3. 申请 UsageGrant：选择组织岗位、裁剪能力/数据范围、确认执行环境约束 → `market-agent-grant` 审批。
4. 审批通过 → Grant ACTIVE；池级部署/可用性检查通过（不产生用户级安装）。
5. DSH「我的岗位」出现岗位；用户启动任务 → 轻量任务信息 → 创建 `Task(mode=SESSION)` 并打开 Session。
6. 执行期间每次工具调用由 PEP 校验 Grant 能力子集 + 数据范围；全程审计。
7. 撤销 Grant / 组织岗位失效 → 新任务立即拒绝；运行中会话任务**立即终止**（安全点、标记 partial、审计）。

### 6.2 Event 线

1. 上架/审核同上。
2. 业务负责人在控制台申请自动化订阅：触发器、任务模板、执行池/标签、并发/配额、输出、失败策略、复核策略 → `market-automation-subscribe` 审批。
3. 审批通过 → Subscription ACTIVE；管理员/自动策略确认执行池容量与调度策略。
4. 触发器命中 → 后台创建 `Task(mode=EVENT)`（幂等去重）→ 按负载调度到池中已注册 DSH 资源 → 执行 TaskRun。
5. 高风险任务进入 `AWAITING_REVIEW`：PDP 判定需复核，PEP 阻止下游副作用；复核人通过/驳回后才允许结果生效；驳回可转会话人工处理。
6. 停用订阅/撤权 → 新任务拒绝；运行中任务**立即终止**；历史 TaskRun/证据保留。

## 7. 治理与安全规则（新增/调整）

| 编号 | 规则 |
|---|---|
| PR-25 | Session 授权主体必须是组织岗位；人员通过岗位归属继承；离岗失去访问。 |
| PR-26 | 授权能力必须是 RolePackage 声明范围的**子集**，可减少不可增加；审批绑定裁剪后的 manifest digest；运行期逐工具调用校验。 |
| PR-27 | Session 不产生 per-user 安装快照；但必须有池级部署/可用性证据与 Release 验签；DSH 资源必须已注册。 |
| PR-28 | 只有已注册且合规的 DSH 资源可拉取企业 Agent 市场清单；未注册资源不返回任何条目（不泄露目录）。 |
| PR-29 | Event 订阅绑定池/标签，不绑定单客户端；调度按负载/兼容/优先级；无容量时按策略排队并告警（不静默丢弃）。 |
| PR-30 | 三类审批 kind 分离：`market-listing-review`、`market-agent-grant`、`market-automation-subscribe`；职责分离、时效、nonce 复用 SEC。 |
| PR-31 | 高风险自动化在 PDP 判定、PEP 阻断：未复核通过不得产生外部副作用；复核/驳回/超时均审计。 |
| PR-32 | 撤权/停用对运行中任务**立即终止**：拒绝新工具调用，按安全点结束，标记 partial，不重写已完成事实；外部副作用补偿按策略。 |
| PR-33 | Session/Event 均固定岗位版本；新版本需新授权/新订阅或新审批，禁止静默替换。 |

## 8. 页面/IA 增补（详见 IA §10）

**控制台（治理面）**：P15 授权管理、P16 自动化订阅、P17 执行池与调度策略、P18 事件任务运行监控、P19 人工复核队列；Listing 编辑器增加执行模式/能力清单/自动化声明。

**DSH（消费面）**：D01 企业 Agent 市场（注册资源门禁）、D02 我的岗位、D03 启动任务/会话、D04 我的申请、D05 自动化（订阅状态/运行历史/待复核）、D06 通知与资源状态。

## 9. 与 BRB 的差异（需 Manager/Human 更新）

| BRB 内容 | 当前差异 | 建议 |
|---|---|---|
| BRB-D3 复用 SEC 审批 | 仍成立；kind 从 2 类扩展为 3 类 | 更新 Decision Log 与 SEC 注册表提案 |
| BRB §6 10 步 Demo（含 `market-install`、安装 ready） | 单链路已被双模式取代 | 拆为 Session 线 + Event 线；保留共享的 1-2 步 |
| BRB-R6 / E7 “撤权只影响后续” | Human 决策 M-07 要求运行中任务立即终止 | 更新 BRB 为“后续拒绝 + 运行中立即终止；已完成事实不改写” |
| BRB §6 第 6 步 `kind=market-install` | 由 `market-agent-grant` / `market-automation-subscribe` 取代 | 更新审批 kind 与历史迁移（OQ-31） |

## 10. 对现有交付物的影响

| 文件 | 变更 | 状态 |
|---|---|---|
| product-brief.md | 增加双模式/DSH 消费面/范围与角色 | 已同步（§10） |
| business-flow.md | 增加双线流程与 Demo 重构；旧 10 步标注为参考 | 已同步（§10） |
| functional-spec.md | 增加 F17～F24、PR-25～33、三 kind、错误码 | 已同步（§8～§11） |
| information-architecture.md | 增加 DSH 端与 P15～P19 | 已同步（§10） |
| design-handoff.md | 增加 UsageGrant/Subscription/Pool/DSH API 与 kind | 已同步（§9） |
| ui-state-matrix.md / interaction-spec.md / traceability-matrix.md | 增补新状态/交互/追溯 | 已同步（§7 / §15～§16 / §8～§9） |
| session-resource-delivery.md | 新增：类型化资源交付、两级 Manifest、8 步会话流程、本地工具、Ready 证据 | 已新增（Product Designer 提议，待 Human 确认） |
| wireframe.md | 新增 DSH 端、P15～P22、会话装载线框 | 已同步（§13～§14） |
| high-fidelity-ui.md / prototype | DSH 端最小链路（选择 Agent → 装载 → Ready → 会话/终止）已实现；Event 线与后台 P15～P22 待更新 | **部分更新** |
| human-decision-card.md / open-questions.md / design-decisions.md | 记录已确认决策与新增未决项 | 已同步 |

## 11. 新增未决事项（阶段三前置）

| ID | 问题 | 影响 | 建议/决策人 |
|---|---|---|---|
| OQ-28 | “组织岗位”数据源：SEC Principal/企业身份是否提供 org position 与人员归属同步？ | Grant 主体与离岗失效 | SEC + Architect，Blocker |
| OQ-29 | 已注册 DSH 资源的判定方式：mTLS/节点身份/设备合规/租户绑定？未注册资源的错误表现？ | DSH 市场门禁与 API | Architect + SEC，Blocker |
| OQ-30 | 立即终止的“安全点”定义：工具调用是否可中断、外部副作用如何补偿、partial 结果如何标注 | 运行安全/审计 | SEC + Architect，Blocker |
| OQ-31 | `market-install` 退役与历史审批/快照兼容 | 迁移与审计连续性 | SEC + Manager，Major |
| OQ-32 | Event 一期触发类型：定时 + API 先行，事件总线/监控规则二期？ | 订阅表单与调度 | Human + Architect，Major |
| OQ-33 | 高风险复核判定、复核人、SLA、超时与驳回后的业务影响 | PDP/PEP 与 DSH 复核 UI | Human + SEC，Major |
| OQ-34 | 执行池无容量策略：排队/拒绝/扩容/降级 | Event SLA | Human + Architect，Major |
| OQ-35 | 能力裁剪粒度：Skill/Tool/上下文/数据范围是否都可裁剪，默认最小集？ | 授权表单与运行期校验 | Human + SEC，Major |

## 12. 下一步

1. 将 M-01～M-07 写入正式 Decision Log；更新 BRB（D3/D4/R6/E7 与审批 kind）。
2. 按本文件更新 wireframe（已完成 §13～§14）、高保真、交互规格、状态矩阵、追溯；会话资源下发/装载见 [session-resource-delivery](./session-resource-delivery.md)。
3. 扩展可交互原型：管理后台原型保持治理流程；**独立 DSH 客户端原型**（`prototype/dsh-client.html`）呈现 Session 消费链路；Event 线与后台 P15～P22 待补。
4. 阶段三 Architect 按 §5/§10 设计 UsageGrant、AutomationSubscription、ExecutionPool、DSH 资源注册/门禁与调度 API。
