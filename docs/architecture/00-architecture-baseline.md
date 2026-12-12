# A/C 主线架构基线

| 项 | 内容 |
|---|---|
| Baseline ID | AC-BASELINE-2026-12-09 |
| Version | 1.0.1 |
| Status | **FROZEN** |
| 确认日期 | 2026-12-09 |
| 勘误 | 1.0.1（2026-12-12）。依据 [ADR-0023](../adr/0023-baseline-six-asset-classes.md)（accepted，Owner / Human）。只改 §4 第 1 条的资产类别名单，1.0.0 原文保留在 §8。这是分类勘误，不表示六类已经完成 |
| 架构决策负责人 | Human |
| 领域 Owner | **A** 资产生产化（Asset / Release）；**B** 安全治理与 Runtime 基础（Principal / Decision / Approval / Action Registry / 审计契约 / 幂等契约）；**C** 资产消费与业务价值验证（RolePackage 消费发布、Listing / Application / Grant、价值观察）；**RUN** 执行（Assignment、装载、TaskRun、运行证据） |
| 适用范围 | A/C 主线的架构边界、验收标准与跨域契约。B 与 RUN 在和 A/C 的集成、数据所有权、治理契约上受本基线约束。不含代码实现、数据库迁移、生产配置和生产准入。 |
| 已知未决事项 | 见 §6。数值阈值、收尾算法、受保护操作全量清单、六类资产的逐类型扩展字段、Gap Assessment 结果均未在本步冻结。 |
| 决策记录 | [ADR-002](decisions/ADR-002-a-c-b-run-boundaries.md)；类别勘误见 [ADR-0023](../adr/0023-baseline-six-asset-classes.md) |

> **冻结的是架构基线和验收标准，不是代码实现。** 后续修改必须关联 ADR，不得直接修改已冻结的架构原则。Gap Assessment 若发现代码与基线冲突，记录差距并提出修正，不迁就现有实现改基线。

本文件是总纲。验收口径见 [01-acceptance-criteria.md](01-acceptance-criteria.md)，所有权与调用链见 [02-domain-ownership-and-integration.md](02-domain-ownership-and-integration.md)，契约清单见 [03-cross-domain-contracts.md](03-cross-domain-contracts.md)。五份文件是同一基线的分册：决议以本文件与 ADR-002 为准，验收以 01 为准，所有权与调用链以 02 为准，契约语义以 03 为准。分册之间若出现不一致，视为基线缺陷，用新 ADR 纠正。

本目录下的 ADR-002 属于 `docs/architecture/decisions/` 基线决策序列，与 `docs/adr/0002`（工具命名空间）不是同一份决策。既有 `docs/adr/` 继续有效。二者对 A/C/B/RUN 边界表述不一致时，以本基线与 ADR-002 为准；不得为对齐旧 ADR 正文或现有实现而改写本基线。修订旧 ADR 必须另开 ADR。

## 1. 三条主线

| 主线 | 定位 | 交付到何处为止 |
|---|---|---|
| **A 资产生产化** | 把六类 Studio 资产做成可引用、可冻结、可验证、可发布的生产可信资产 | 产出 **Release**。A 验证下游消费结果，授权与 Assignment 不在 A |
| **B 安全治理与 Runtime 基础** | 统一身份、授权决策、审批、Action Registry、审计契约和幂等契约，并作为 Runtime 执行受保护动作时的策略基础 | 治理契约与决策。业务对象的行所有权留在各领域 |
| **C 资产消费与业务价值验证** | 把 A 的 Release 消费成可上架、可申请、可授权的岗位能力，并验证使用、岗位、业务三层价值 | 消费闭环与价值证据。执行事实在 RUN |

**RUN 执行** 不是第四条产品主线的替代名称。它是执行领域：接收已授权的发布，完成 Assignment、装载和 TaskRun，交回运行证据。A 生产可信资产，C 消费与价值，RUN 执行。

## 2. 三条最终决议

### 决议 R1：A 生产可信资产，C 消费与价值，RUN 执行

A 的生产闭环止于 Release：资产创建、注册、验证、依赖解析、构建、版本冻结、受控审批、Release。Release 绑定不可变版本与 Digest。

授权分配由 C/RUN 负责。C 持有 Listing、Application、Grant 以及面向消费的 RolePackage Build/Release；RUN 持有 Assignment、Manifest/Load 与 TaskRun。A 验证下游消费结果，不承担分配职责。A 只产出 Release。

### 决议 R2：B 统一治理契约，不接管业务数据所有权

B 统一 Principal、Decision、Action Registry。版本 ID 各领域自管。幂等契约统一，幂等事实归各领域。

B 回答「这一次、这个主体、这个租户、这个动作，现在是否允许」。B 不因此拥有 Asset、Release、RolePackage、Grant、Assignment 或 TaskRun 的业务行。审批通过不等于长期使用权，Grant 存在也不等于这一次调用可以跳过 Decision。

### 决议 R3：局部验收≠集成闭环通过

单模块、单页面、桩或仅 mock 的通过，只说明局部行为。A 闭环与 C 闭环的通过，必须在真实调用链上成立。真实调用链的验收环境是真实集成环境，或隔离 LAB 中调用真实服务，验证真实身份和策略。不要求直接在生产执行。

## 3. 五项校准

以下五项是 Human 于 2026-12-09 复核后的校准，与三条决议同时生效。

1. **授权分配。** A 的验收闭环中，授权分配是下游步骤，不是 A 的职责。A 只产出 Release。授权与 Assignment 由 C/RUN 负责。A 验证下游消费结果，不承担分配职责。
2. **四眼审批适用范围。** 规定的受保护操作强制四眼。本阶段 Grant 全部强制四眼，写为当前阶段验收要求。四眼是两名不同主体的批准；同一主体不能完成四眼。
3. **Action Registry。** 受策略保护的 Action 必须注册。普通内部操作不必全部纳入审批体系。未注册的受策略保护 Action 失败关闭，不得执行，也不得进入审批。
4. **幂等。** 目标是重复请求和并发请求不产生重复有效业务结果。本基线不承诺分布式绝对 exactly-once。传输可以至少一次，领域事实层必须收成一次有效结果。
5. **真实调用链验收环境。** 在真实集成环境或隔离 LAB 中调用真实服务，验证真实身份和策略。不要求直接在生产执行。生产准入仍是独立决定。

## 4. 三个技术约束

1. **Asset Model V2。** 统一公共字段：Asset ID、Type、Version、Status、Owner、Tenant、Digest、Lifecycle。类型化扩展字段按资产类型各自定义。各 Studio 共享统一生命周期和版本体系。不要求六类资产完全相同的配置结构。本基线所称六类资产，指 Skill、Tool、Knowledge、Context、Ontology、Schema。Connector 不是资产类别，保留为交付通道：只出现在 Manifest `entry.delivery`（取值 `CONNECTOR`）和 `mcp-connectors/` 接入目录中。移出资产类别不移除其接入能力、运行状态、健康检查、连接授权和审计治理；作为交付通道，它仍受适用的身份认证、权限控制、运行时策略和审计约束。1.0.0 将 Connector 列入六类的原文保留在 §8，不再作为现行类别。本条是分类勘误，不表示六类已经完成生产化。
2. **撤权与运行时策略。** 撤权后，运行中 TaskRun 的后续每次受保护 Tool 调用也应重新经 PDP 检查。安全收尾由明确策略决定，不依赖 Runtime 自行判断。Runtime 执行策略，不选择策略。
3. **身份追踪。** 三种身份关系必须可区分并可审计：Human Actor、Agent/Runtime Principal、Enterprise Service Identity。委托执行关系可审计。企业服务账号执行时，仍须保留实际发起人，不因企业服务账号丢失实际发起人。

## 5. 适用范围

本基线约束：

- A 如何成为生产可信资产，以及 A 与下游的交接面；
- C 如何消费 Release 并证明价值；
- RUN 如何在授权与策略之下执行；
- B 如何以契约和决策约束上述行为，同时把业务数据留在各领域；
- 跨域负向场景必须用真实调用链证明。

本基线不约束：

- 某次实现选用的表、框架、接口路径或迁移序号；
- 指标的数值阈值、时间窗和样本量；
- 生产窗口、生产准入、生产执行；
- 六类资产各自的扩展字段模式；
- 撤权之后具体采用哪一种收尾动作，只要该动作来自明确策略，并且后续受保护 Tool 调用重新经过 PDP。

## 6. 已知未决事项

| # | 未决内容 | 本基线已经定下的边界 |
|---|---|---|
| OI-1 | 受保护操作的全量清单 | 规定的受保护操作强制四眼；本阶段 Grant 全部强制四眼。新增项由 B 登记，不得放宽 Grant 四眼 |
| OI-2 | 撤权后的具体安全收尾动作 | 后续每次受保护 Tool 调用重新经 PDP；收尾由明确策略决定，Runtime 不自行判断 |
| OI-3 | A/C 指标的数值阈值、时间窗、样本量 | 只冻结口径、负向场景和证据要求 |
| OI-4 | 生产准入与是否在生产执行验收 | 验收使用真实集成环境或隔离 LAB；不要求直接在生产执行 |
| OI-5 | 六类资产的类型化扩展字段 | 公共字段、生命周期和版本体系已统一；配置结构允许按类型不同 |
| OI-6 | 现有代码及 `docs/adr/` 与本基线的差距 | Gap Assessment 尚未执行。发现冲突时记录差距并提出修正，不回改本基线 |

## 7. 与既有决策记录的关系

| 既有记录 | 本基线如何使用它 |
|---|---|
| `docs/adr/0005` Assignment | Assignment 事实归 RUN。A 不承担分配职责 |
| `docs/adr/0012` 终止与安全点 | 可作为一种已被明确采纳的收尾策略存在。它不是 Runtime 在撤权现场自行选择的默认算法 |
| `docs/adr/0014` Asset V2 | 公共身份、版本、Digest、生命周期与本基线一致。六类资产的配置结构不要求相同 |
| `docs/adr/0017` 使用权 / 决策 / 资产权限分离 | Grant 业务事实归 C，Decision 归 B。审批通过不产生长期使用权 |
| `docs/adr/0018` Runtime 身份与委托 | 身份契约必须保住 Human Actor、Runtime Principal 与委托关系。企业服务身份不能覆盖实际发起人 |

这些引用不改变既有 ADR 自己的状态，也不把它们的实现参数（令牌格式、TTL、表名）升格为本基线的冻结内容。实现参数与本基线冲突时，记入 Gap Assessment。

## 8. 版本变更记录

本表记录冻结正文的名单勘误。1.0.1 只调整资产类别口径。它不表示六类资产已经完成生产化，不改变 M2/M4 门状态，不修改 ADR-0014 或 ADR-0019 的状态，也不授权代码、迁移或生产变更。

| 版本 | 日期 | 依据 | 范围 | 名单 |
|---|---|---|---|---|
| 1.0.0 | 2026-12-09 | Human 冻结 | 基线初版。五份分册同版 | Ontology、Skill、Tool、Knowledge、Schema、Connector |
| 1.0.1 | 2026-12-12 | [ADR-0023](../adr/0023-baseline-six-asset-classes.md)（accepted，2026-12-12，Owner / Human） | 本文件 §4 第 1 条；[01-acceptance-criteria.md](01-acceptance-criteria.md) §2「模型一致性」；[03-cross-domain-contracts.md](03-cross-domain-contracts.md) §2；[ADR-002](decisions/ADR-002-a-c-b-run-boundaries.md) D3.1。[02-domain-ownership-and-integration.md](02-domain-ownership-and-integration.md) 未改名单，仍为 1.0.0。`asset/1.0` 契约版本不变 | Skill、Tool、Knowledge、Context、Ontology、Schema。Connector 不再列为资产类别，保留为交付通道 |

### 1.0.0 原文（保留，不再作为现行资产类别）

以下四句是 1.0.0 冻结原文。本勘误不删除它们。现行口径以各处正文为准。

1. 本文件 §4 第 1 条：
   > 本基线所称六类资产，指 Ontology、Skill、Tool、Knowledge、Schema、Connector 六个 Studio 所生产的资产。
2. [01-acceptance-criteria.md](01-acceptance-criteria.md) §2「模型一致性」成立条件：
   > Ontology、Skill、Tool、Knowledge、Schema、Connector 都能呈现 Asset ID、Type、Version、Status、Owner、Tenant、Digest、Lifecycle。配置结构可以不同
3. [03-cross-domain-contracts.md](03-cross-domain-contracts.md) §2：
   > Ontology、Skill、Tool、Knowledge、Schema、Connector 共享统一生命周期和版本体系。
4. [ADR-002](decisions/ADR-002-a-c-b-run-boundaries.md) D3.1：
   > 不要求六类资产（Ontology、Skill、Tool、Knowledge、Schema、Connector）完全相同的配置结构。

### 1.0.1 现行口径

- 六类为 Skill、Tool、Knowledge、Context、Ontology、Schema。
- Connector 保留为交付通道：Manifest `entry.delivery` 的合法取值包含 `CONNECTOR`；`mcp-connectors/` 仍是外部系统接入目录。
- Connector 从资产类别中移出，不表示其接入能力、运行状态、健康检查、连接授权和审计治理被移除。作为交付通道，它仍须接受适用的身份认证、权限控制、运行时策略和审计约束。
- 本勘误不新增或删除 `asset_type` 种子，不改 `delivery_channels`，不改迁移或产品代码。分类调整不是「六类已完成」的证据。
