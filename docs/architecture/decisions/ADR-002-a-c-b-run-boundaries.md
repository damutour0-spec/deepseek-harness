# ADR-002. A/C/B/RUN 边界：生产、消费、执行与治理契约

- Baseline ID：AC-BASELINE-2026-12-09
- Version：1.0.1
- 状态：**FROZEN**
- 确认日期：2026-12-09
- 勘误：1.0.1（2026-12-12）。依据 [ADR-0023](../../adr/0023-baseline-six-asset-classes.md)（accepted，Owner / Human）。只改 D3.1 的资产类别名单。1.0.0 原文保留在文末版本变更记录。这是分类勘误，不表示六类已经完成
- 架构决策负责人：Human
- 领域 Owner：**A** 资产生产化（Asset / Release）；**B** 安全治理与 Runtime 基础（Principal / Decision / Approval / Action Registry / 审计契约 / 幂等契约）；**C** 资产消费与业务价值验证（RolePackage 消费发布、Listing / Application / Grant、价值观察）；**RUN** 执行（Assignment、装载、TaskRun、运行证据）
- 适用范围：A/C 主线架构基线。B 与 RUN 在集成、数据所有权和治理契约上受本决定约束。不含代码实现和生产准入。
- 已知未决事项：受保护操作全量清单、撤权收尾算法、指标数值阈值、生产准入、六类资产的逐类型扩展字段、Gap Assessment 结果。详见 [00-architecture-baseline.md](../00-architecture-baseline.md) §6。
- 澄清注记：2026-12-09，见文末。该次澄清不递增 Version。Human 确认前，注记与已改写的正文一起读。
- 版本变更：2026-12-12，依据已接受的 ADR-0023，Version 1.0.0 → 1.0.1。只改 D3.1 的资产类别名单。1.0.0 原文保留在文末版本变更记录。

> **冻结的是架构基线和验收标准，不是代码实现。** 后续修改必须关联 ADR，不得直接修改已冻结的架构原则。Gap Assessment 若发现代码与基线冲突，记录差距并提出修正，不迁就现有实现改基线。

本决定是 `docs/architecture/decisions/` 基线序列中的 ADR-002。它与 `docs/adr/0002`（工具命名空间）不是同一份决策。配套分册：

- [00-architecture-baseline.md](../00-architecture-baseline.md)
- [01-acceptance-criteria.md](../01-acceptance-criteria.md)
- [02-domain-ownership-and-integration.md](../02-domain-ownership-and-integration.md)
- [03-cross-domain-contracts.md](../03-cross-domain-contracts.md)

## 背景

A/C 主线需要一份可以验收的架构边界。此前资产、市场、审批、Assignment 和 Runtime 各自有决策记录，但「谁生产、谁消费、谁执行、谁只提供治理契约」还没有被收成一组冻结决议。缺少这组决议时，会出现三种滑动：

- A 把授权分配写进自己的闭环，Grant 和 Assignment 的所有者变得不清楚；
- B 为了统一治理而接管业务数据，或者各领域私自复制 Principal 与 Action 名字；
- 模块测试通过被写成集成闭环通过，验收环境被理解成必须上生产，或被理解成 mock 即可。

Human 已冻结第 2 步：验收标准、集成关系、跨域契约。本 ADR 把该步记为架构决定。

## 决策

### D1. 三条决议

1. **A 生产可信资产，C 消费与价值，RUN 执行。** A 只产出 Release。授权与 Assignment 由 C/RUN 负责。A 验证下游消费结果，不承担分配职责。
2. **B 统一治理契约，不接管业务数据所有权。** Principal、Decision、Action Registry 由 B 统一。版本 ID 各领域自管。幂等契约统一，事实归各领域。
3. **局部验收不等于集成闭环通过。** 闭环通过必须在真实调用链上证明。

### D2. 五项校准

1. A 的验收闭环中，授权分配是 C/RUN 的职责。A 的职责在 Release 结束，随后只验证消费是否发生。
2. 规定的受保护操作强制四眼。本阶段 Grant 全部强制四眼，写为当前阶段验收要求。四眼由两名不同主体完成，申请人不充当批准人。
3. 受策略保护的 Action 必须注册。普通内部操作不必全部纳入审批体系。未注册的受策略保护 Action 失败关闭。
4. 幂等的目标是重复请求和并发请求不产生重复有效业务结果。不承诺分布式绝对 exactly-once。
5. 真实调用链在真实集成环境或隔离 LAB 中验证，调用真实服务，验证真实身份和策略。不要求直接在生产执行。

### D3. 三个技术约束

1. **Asset Model V2。** 公共字段为 Asset ID、Type、Version、Status、Owner、Tenant、Digest、Lifecycle，外加类型化扩展字段。各 Studio 共享统一生命周期和版本体系。不要求六类资产（Skill、Tool、Knowledge、Context、Ontology、Schema）完全相同的配置结构。Connector 不是资产类别，保留为交付通道（Manifest `entry.delivery` 的 `CONNECTOR`，以及 `mcp-connectors/` 接入目录）。1.0.0 原文保留在文末版本变更记录。本条是分类勘误，不表示六类已经完成生产化。
2. **撤权与运行时策略。** 撤权后，运行中 TaskRun 的后续每次受保护 Tool 调用也应重新经 PDP 检查。安全收尾由明确策略决定，不依赖 Runtime 自行判断。
3. **身份追踪。** Human Actor、Agent/Runtime Principal、Enterprise Service Identity 三种关系以及委托执行关系可审计。不因企业服务账号丢失实际发起人。

### D4. 契约集合

跨主线契约为八份，版本均为 `1.0`（2026-12-09）：Asset、Release、Identity、Authorization、Approval、Runtime、Audit、Idempotency。Owner、消费者、兼容性规则和验收证据以 [03-cross-domain-contracts.md](../03-cross-domain-contracts.md) 为准。

Authorization 的 Decision 语义归 B；Grant 的业务行归 C；Assignment 的业务行归 RUN。Audit 与 Idempotency 的契约归 B，事实归各领域。

## 备选方案

| 方案 | 内容 | 结论 |
|---|---|---|
| A | A 拥有从创建到 Assignment 的整条写链，C 只做展示 | 否决。授权分配与生产可信资产绑在一起，Grant 撤权无法独立于资产版本 |
| B | B 为了统一治理，拥有 Asset、Grant、TaskRun 的业务行 | 否决。治理契约和业务数据所有权被合成一件事，领域版本 ID 无法自管 |
| C | 各领域自备 Principal、审批和幂等规则 | 否决。同一主体和同一动作会有多套名字，跨域负向无法用同一口径验收 |
| D | 模块测试通过即闭环通过 | 否决。局部验收看不到真实身份、真实策略和 Digest 交接 |
| E | 幂等定义为分布式绝对 exactly-once | 否决。传输重试必然存在，绝对一次送达不可作为验收承诺 |
| F | 闭环验收必须在生产执行 | 否决。生产准入是独立决定。真实集成环境或隔离 LAB 已足以验证真实服务、真实身份和真实策略 |
| G | 六类资产使用完全相同的配置结构 | 否决。需要统一的是身份、版本、生命周期和 Digest，不是各 Studio 的类型化字段 |
| H | 撤权后由 Runtime 选择立刻终止、跑完或跳过后续检查 | 否决。安全收尾是策略。Runtime 执行策略，并在每次受保护 Tool 调用上重新询问 PDP |
| **采纳** | D1、D2、D3、D4 | Human 于 2026-12-09 冻结 |

## 后果

正面：

- A、C、RUN 的交接面可以按 Release、Grant、Assignment 三段验收。
- 跨域负向 N1–N7 有稳定口径，且不依赖生产窗口。
- B 的统一范围明确停在 Principal、Decision、Action Registry、审批、审计契约和幂等契约。
- 六类资产可以保持不同的类型化配置，同时接受同一套版本与生命周期检查。

负面：

- 现有实现若由 A 写入授权、由 Runtime 自选收尾、用单人批准完成 Grant、或用 mock 代替调用链，都会与本决定冲突。这些冲突留给 Gap Assessment 记录并提出修正。
- 本阶段 Grant 全部四眼，严于「仅高风险 Grant 四眼」。未完成四眼的 Grant 不能按本基线验收。
- 幂等只承诺有效业务结果不重复。调用方仍会看到重试、冲突和至少一次的传输。
- 既有 `docs/adr/0012` 描述的安全点终止，只有在它被登记为明确策略时才适用于一次撤权。它不是 Runtime 的自行判断。
- 既有 `docs/adr/0005`、`0014`、`0017`、`0018` 的实现参数（表、令牌、TTL、错误码）不是本决定的冻结内容。参数与本决定的原则冲突时，记差距，不回改本决定。

本决定不授权修改生产，不授权为了对齐基线而直接改代码。代码修正须另有任务，并在修正时引用本 ADR。

## 校准项

本节把 Human 复核意见收成可检查的条目。实现或后续文档若削弱其中任何一条，就是对本决定的破坏性变更。

| # | 校准 | 冻结后的检查方法 |
|---|---|---|
| C1 | 授权分配 | 闭环证据里 Grant 与 Assignment 的写入者是 C 与 RUN。A 的证据是下游消费结果，不是分配记录 |
| C2 | 四眼范围 | 已登记的受保护操作有两名不同主体。本阶段每一笔 Grant 都有四眼。同主体第二票失败 |
| C3 | Action Registry | 受策略保护的 Action 在注册之后才进入审批或执行。普通内部操作可以不进入审批体系 |
| C4 | 幂等 | 重复与并发只留下一个有效业务结果。文档和证据都不把该结果写成绝对 exactly-once |
| C5 | 验收环境 | 证据的环境标签是 `integration` 或 `lab`，身份和策略来自真实服务。生产执行不作为通过条件 |

技术约束的检查方法：

| # | 约束 | 冻结后的检查方法 |
|---|---|---|
| T1 | Asset Model V2 | 六类资产都能呈现八个公共字段和同一生命周期。至少两类的扩展字段不同，且都不替代 Version 或 Digest |
| T2 | 撤权复检 | 运行中 TaskRun 在撤权之后的下一次受保护 Tool 调用有新的 PDP Decision，Decision 引用明确策略 |
| T3 | 身份追踪 | 服务账号调用的审计同时含有 Enterprise Service Identity 与实际发起人，委托可单独读出 |

## 澄清注记（2026-12-09）

Kimi 复核为 CONDITIONAL PASS。下面两条只消除分册之间的措辞冲突，不改变 D1–D4，不递增 Version `1.0.0`。Human 确认后才递增版本并进入 Gap Assessment。本注记即该澄清所关联的 ADR；不得把注记写成迁就现有实现。

### N-1. Grant 有效性是 Decision 的输入

[02-domain-ownership-and-integration.md](../02-domain-ownership-and-integration.md) §4.4 原稿把「确认 Grant 仍有效」放在 PDP 之前，并规定任一步失败即失败关闭。这会使撤权后的调用在产生 Decision 之前返回，与 [01-acceptance-criteria.md](../01-acceptance-criteria.md) §3.2、§4 以及 [03-cross-domain-contracts.md](../03-cross-domain-contracts.md) §5、§7 冲突。

澄清后的口径：每个受保护操作都必须经 PDP 产生一条新的 Decision。Grant 当前是否有效，是这条 Decision 的输入，不是前置闸门。撤权后的受保护操作必须重新评估，并留下拒绝的 Decision 与审计证据。没有新 Decision 不得执行。安全收尾仍由明确策略决定；若策略要求收尾动作，该动作是另一次引用该策略的 Decision，不由 Runtime 自行判断，也不代替上述拒绝记录。

同步正文：02 §2 的 Grant 行、§4.3 第 5 步、§4.4。

### N-2. 受控发布与授权动作无条件四眼

02 §4.1 原稿把「是否发起审批」条件化为「该发布属于规定的受保护操作」，并写明本阶段没有把全部 Release 都声明为受保护操作。这与 01 的受控审批、03 的 Release 契约和负向场景 N1（未批准发布阻断）不一致。

澄清后的口径：规定的受控发布和授权动作，含本阶段全部 Grant，必须无条件走四眼审批。不得因尚未列入「其他受保护操作」清单而跳过。普通内部操作不必纳入审批体系。未批准不得发布。OI-1 仍然只开放其余受保护操作的全量清单，不开放受控发布和本阶段 Grant 的四眼。

同步正文：02 §4.1；01 §2.1 中把「是否四眼」系于受保护操作的那一句，改为与本注记相同的口径。

## 版本变更记录

2026-12-09 的澄清注记仍然有效，并且仍然不因该次澄清本身而升版。1.0.1 只记录 ADR-0023 授权的名单勘误。D1–D4 的其余条文不改。

| 版本 | 日期 | 依据 | 范围 |
|---|---|---|---|
| 1.0.0 | 2026-12-09 | Human 冻结 | 本决定初版。D3.1 将六类写为 Ontology、Skill、Tool、Knowledge、Schema、Connector |
| 1.0.1 | 2026-12-12 | [ADR-0023](../../adr/0023-baseline-six-asset-classes.md)（accepted，2026-12-12，Owner / Human） | 只改 D3.1 的资产类别名单 |

1.0.0 的 D3.1 原文保留如下，不再作为现行资产类别：

> 不要求六类资产（Ontology、Skill、Tool、Knowledge、Schema、Connector）完全相同的配置结构。

现行六类为 Skill、Tool、Knowledge、Context、Ontology、Schema。Connector 保留为交付通道（Manifest `entry.delivery` 的 `CONNECTOR`，以及 `mcp-connectors/` 接入目录），不是资产类别。四处冻结位置的原文汇总见 [00-architecture-baseline.md](../00-architecture-baseline.md) §8。本记录不表示六类已经完成生产化，不修改 ADR-0014 或 ADR-0019 的状态，也不授权代码、迁移或生产变更。

## 如何修改本决定

本决定状态为 FROZEN。后续修改必须关联新的 ADR，不得直接改写上面的原则来适应代码、旧 ADR 或某一次局部验收。新 ADR 需要 Human 确认后，才能递增本基线的 Version。

Gap Assessment 的产出是差距清单和修正建议。差距清单不是修改本决定的授权。
