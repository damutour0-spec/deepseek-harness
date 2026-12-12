# A/C 验收闭环与衡量指标

| 项 | 内容 |
|---|---|
| Baseline ID | AC-BASELINE-2026-12-09 |
| Version | 1.0.1 |
| Status | **FROZEN** |
| 确认日期 | 2026-12-09 |
| 勘误 | 1.0.1（2026-12-12）。依据 [ADR-0023](../adr/0023-baseline-six-asset-classes.md)（accepted，Owner / Human）。只改 §2「模型一致性」的资产类别名单。1.0.0 原文保留在 [00-architecture-baseline.md](00-architecture-baseline.md) §8。这是分类勘误，不表示六类已经完成 |
| 架构决策负责人 | Human |
| 领域 Owner | **A** 资产生产化（Asset / Release）；**B** 安全治理与 Runtime 基础（Principal / Decision / Approval / Action Registry / 审计契约 / 幂等契约）；**C** 资产消费与业务价值验证（RolePackage 消费发布、Listing / Application / Grant、价值观察）；**RUN** 执行（Assignment、装载、TaskRun、运行证据） |
| 适用范围 | A 闭环、C 闭环、跨域负向场景的口径、证据与环境。适用于真实集成环境或隔离 LAB。不含生产准入，不含数值 SLO。 |
| 已知未决事项 | 指标数值阈值、时间窗和样本量未冻结。受保护操作全量清单、撤权收尾算法、六类扩展字段、Gap Assessment 结果未冻结。见 [00-architecture-baseline.md](00-architecture-baseline.md) §6。 |
| 决策记录 | [ADR-002](decisions/ADR-002-a-c-b-run-boundaries.md)；类别勘误见 [ADR-0023](../adr/0023-baseline-six-asset-classes.md) |

> **冻结的是架构基线和验收标准，不是代码实现。** 后续修改必须关联 ADR，不得直接修改已冻结的架构原则。Gap Assessment 若发现代码与基线冲突，记录差距并提出修正，不迁就现有实现改基线。

总纲见 [00-architecture-baseline.md](00-architecture-baseline.md)。调用链见 [02-domain-ownership-and-integration.md](02-domain-ownership-and-integration.md)。契约见 [03-cross-domain-contracts.md](03-cross-domain-contracts.md)。

## 1. 怎样才算闭环通过

局部验收不等于集成闭环通过。下列情况只构成局部验收：单仓库单元测试、单模块接口测试、只走桩或 mock 的流程、只证明页面可打开、只证明一条 SQL 或一个函数返回预期。

A 闭环或 C 闭环通过，必须同时满足：

1. 闭环各步在同一次可追溯场景中按顺序发生，版本 ID 与 Digest 前后一致；
2. 身份是真实身份，策略是真实策略，决策由 B 的 Decision 给出；
3. 环境是真实集成环境，或隔离 LAB 中调用真实服务；
4. 负向场景在同一环境证明「有效业务结果没有产生」；
5. 证据能还原 Human Actor、Agent/Runtime Principal、Enterprise Service Identity 以及委托关系。

不要求直接在生产执行。在生产之外的真实服务上通过，不得写成生产准入。

## 2. A 验收闭环

### 2.1 路径

资产创建 → 注册 → 验证 → 依赖解析 → 构建 → 版本冻结 → 受控审批 → Release → 授权分配（C/RUN 职责） → Runtime 装载消费 → 运行反馈。

| 步骤 | 归属 | 通过时必须留下的事实 |
|---|---|---|
| 创建、注册 | A | Asset ID、Type、Owner、Tenant、生命周期起点 |
| 验证、依赖解析 | A | 验证结论、依赖版本 ID、缺依赖时失败 |
| 构建、版本冻结 | A | 不可变 Version、Digest、冻结后的内容不被原地改写 |
| 受控审批 | A 发起，B 决策 | 审批对象是已冻结版本；未批准不得发布 |
| Release | A | Release 只引用已冻结版本与 Digest |
| 授权分配 | C/RUN | Grant 与 Assignment 的事实出现在 C 与 RUN，不出现在 A 的写模型里 |
| Runtime 装载消费 | RUN | 装载的 Digest 与 Release 一致 |
| 运行反馈 | RUN 产生，A 读取 | 反馈指向原版本；改进另开新版本 |

A 只产出 Release。授权分配是闭环中的下游验证点：A 要看到真实消费发生，从而证明 Release 可被消费；分配动作本身由 C/RUN 负责。A 验证下游消费结果，不承担分配职责。

受控审批使用 B 的 Approval 契约。规定的受控发布必须无条件走四眼审批，未批准不得发布。本阶段全部 Grant 同样无条件四眼。普通内部操作不必纳入审批体系。

### 2.2 指标口径

阈值未冻结。下表冻结的是「量什么、什么叫成立、证据是什么」。

| 指标 | 口径 | 成立条件 | 证据 |
|---|---|---|---|
| 版本可信 | 被引用对象绑定不可变 Version 与 Digest | 消费、装载、审批引用的 Digest 与 Release 记录一致；冻结后无原地改写 | Version、Digest、引用方、比较结果 |
| 可回滚 | 失败后回到先前已发布且 Digest 仍可验证的版本 | 新版本停止被新任务引用；历史 TaskRun 仍指向当时的版本，不被改写成新版本 | 前后 Version、回滚决定、新旧引用 |
| 跨 Runtime 可用 | Release 以公共契约被 Runtime 消费，而不是被某个 Studio 私有装载器消费 | 装载走 Runtime 契约；公共字段与 Digest 足够识别该版本；类型化扩展字段不构成第二套版本。多 Runtime 的生产认证不在本步 | Runtime 身份、Release 引用、Digest 一致的装载记录 |
| 质量门禁 | 未验证、依赖不闭合或未经受控审批的版本不能成为 Release | 负向「未批准发布阻断」成立；通过门禁的 Release 能指出审批与验证记录 | 拒绝记录，以及成功路径上的验证 ID、审批 ID |
| 运营可视 | 闭环各步可查询，且能分开看见资产、版本、审批和消费 | 能回答：哪个资产、哪一版、谁批准、谁在消费。可视查询本身不构成授权 | 按 Tenant、Asset ID、Release、TaskRun 检索到的审计与状态 |
| 模型一致性 | 六类资产共享公共字段、生命周期和版本体系 | Skill、Tool、Knowledge、Context、Ontology、Schema 都能呈现 Asset ID、Type、Version、Status、Owner、Tenant、Digest、Lifecycle。配置结构可以不同。Connector 不是资产类别，不按资产呈现上述字段；它保留为交付通道（Manifest `entry.delivery` 的 `CONNECTOR`，以及 `mcp-connectors/` 接入目录） | 至少两类资产的公共字段对照；类型化扩展字段不替代公共身份。本行不是六类已经完成的证据 |
| 发布完整性 | Release 引用的版本集合与 Digest 集合封闭 | 缺依赖、未冻结版本、Digest 不一致都不能发布 | Release 清单、依赖闭包、Digest 清单 |

「模型一致性」一行的类别名单在 1.0.1 调整。1.0.0 原文不删除，保留在 [00-architecture-baseline.md](00-architecture-baseline.md) §8。

跨 Runtime 可用证明的是契约可被 Runtime 消费。环境里只有一个 Runtime 时，证据仍然必须走 Runtime 装载契约。不得用「已有第二个生产 Runtime」作为本步的通过条件，也不得因此改口径。

## 3. C 验收闭环

### 3.1 路径

A Release → RolePackage Build/Release → Listing → Application → 四眼审批 → Grant → Assignment → Manifest/Load → TaskRun → BusinessOutcome。

| 步骤 | 归属 | 通过时必须留下的事实 |
|---|---|---|
| A Release | A，只读输入 | C 引用 A 的 Version 与 Digest，不另编一套资产版本 |
| RolePackage Build/Release | C | 岗位包版本 ID 由 C 铸造，钉住 A 的 Release 与 Digest |
| Listing、Application | C | 申请能力是已发布能力的子集 |
| 四眼审批 | C 发起，B 决策 | 本阶段每笔 Grant 都经过四眼；两名不同主体；申请人不充当批准人 |
| Grant | C | 范围、期限、主体、Release；失效后不能再授权执行 |
| Assignment | RUN | 绑定已授权的 RolePackage Release 与 Digest |
| Manifest/Load、TaskRun | RUN | 装载 Digest 一致；TaskRun 带真实身份与委托 |
| BusinessOutcome | C 记录业务复核，RUN 提供运行事实 | 结果能追溯到 Release、Grant、身份和 TaskRun |

### 3.2 指标口径

| 指标 | 口径 | 成立条件 | 证据 |
|---|---|---|---|
| 消费闭环 | 上表从 A Release 到 BusinessOutcome 的每一步都发生在同一条可追溯链上 | 缺任一环不得宣称闭环通过。局部页面或单测不算 | 每步的对象 ID、版本、Digest、主体、时间顺序 |
| 授权治理（含撤权策略） | 使用权来自四眼之后的 Grant；每一次受保护执行仍走 Decision | 本阶段 Grant 全部强制四眼。失效 Grant 阻断。撤权后运行中 TaskRun 的后续每次受保护 Tool 调用重新经 PDP 检查。安全收尾由明确策略决定，不依赖 Runtime 自行判断 | 两名批准人、Grant 状态、撤权时间、撤权后的 PDP 决定、生效中的收尾策略 ID |
| 价值三层 | 使用、岗位、业务三层分开计量，不合成一个分数 | 见 §3.3。上一层证据不能代替下一层 | 三层各自的分子、分母、时间窗、来源；窗的具体数值未冻结 |
| 优化闭环 | 运行反馈进入下一版资产，不改写已冻结版本 | 新版本重新走 A 闭环。反馈不授予 A 分配职责，也不直接改 Grant 或 Assignment | 反馈所指向的原 Version，以及新版本的 Asset ID / Version |

### 3.3 价值三层

三层回答三个不同问题。

| 层 | 问题 | 成立时能看见什么 | 不能用来宣称的事 |
|---|---|---|---|
| 使用价值 | 被授权主体是否实际消费了这个 Release | 装载与 TaskRun 发生在该 Grant 与该 Digest 上 | 岗位达标或业务成效 |
| 岗位价值 | TaskRun 是否达到 RolePackage 已声明的任务标准 | 任务结果与事先声明的标准可对照、可复核 | 业务方尚未复核的业务成效 |
| 业务价值 | BusinessOutcome 是否按既定业务口径被复核为有效 | 业务复核指向固定 Release、Grant、身份和 TaskRun | 仅凭 HTTP 成功或模型输出 |

没有业务层证据时，任务成功只证明岗位层。没有使用层证据时，不得从业务叙述反推「平台已经消费该 Release」。

## 4. 跨域负向场景

全部在真实调用链上验证：真实集成环境，或隔离 LAB 中的真实服务、真实身份、真实策略。不要求直接在生产执行。

| ID | 场景 | 期望 | 同时必须证明 |
|---|---|---|---|
| N1 | 未批准发布阻断 | 未通过受控审批的版本不能成为可消费 Release | 没有新的有效 Release 被下游引用 |
| N2 | 失效 Grant 阻断 | 过期、拒绝或已撤权的 Grant 不能再打开执行 | 没有新的有效 TaskRun 靠该 Grant 开始 |
| N3 | Digest 不一致拒绝 | 装载、执行或发布引用的 Digest 与冻结版本不一致时拒绝 | 没有以降级 Digest 继续的有效结果 |
| N4 | 跨租户拒绝 | 主体、资产、Grant、Assignment 的 Tenant 不一致时拒绝 | 没有跨租户的有效对象 |
| N5 | 非授权 Principal 拒绝 | 没有被授权的 Principal 不能消费或执行 | Decision 为拒绝；没有补写出来的 Grant |
| N6 | 重复提交不产生重复对象 | 同一业务请求的重复提交与并发提交只留下一个有效业务结果 | 对象 ID 相同，或第二次得到原结果；不出现第二份有效 Release、Grant 或 TaskRun |
| N7 | 四眼同主体失败 | 同一主体不能投出四眼所需的两票；申请人不能批准自己的 Grant | 审批不通过；Grant 不进入有效状态 |

N6 证明的是有效业务结果不重复。它不证明传输层绝对只送达一次。幂等目标是重复请求和并发请求不产生重复有效业务结果。不承诺分布式绝对 exactly-once。

N2 与撤权约束一起看：Grant 失效后，新的执行被阻断；已经在跑的 TaskRun，其后续每次受保护 Tool 调用重新经 PDP 检查。安全收尾策略的标识必须出现在证据里。Runtime 自行选择的收尾不算通过。

N7 覆盖本阶段全部 Grant。规定的其他受保护操作同样强制四眼；那些操作的全量清单属于未决事项 OI-1，未登记之前不得把普通内部操作当成必须四眼。

## 5. 证据要求

每份闭环证据至少包含：

| 字段 | 要求 |
|---|---|
| 环境 | `integration` 或 `lab`。不得标注为生产通过 |
| 身份 | Human Actor；若存在执行，还要有 Agent/Runtime Principal。使用企业服务账号时，同时记下 Enterprise Service Identity 和实际发起人 |
| 委托 | 谁委托谁执行。没有委托时显式为空，不得省略字段 |
| 租户 | 每个业务对象的 Tenant |
| 版本 | 各领域自己的版本 ID，以及被引用的上游版本 ID |
| Digest | 发布、装载、执行三处的 Digest 及比较结果 |
| 决策 | Decision ID、允许或拒绝、策略版本 |
| 审批 | 受保护操作的两名不同主体；Grant 在本阶段始终要有 |
| 幂等 | 键、第一次产生的对象 ID、第二次返回的同一有效结果 |
| 负向 | 拒绝原因，以及「没有产生有效业务对象」的核对 |

证据由产生该事实的领域保存。B 规定审计契约的必填字段，不把各领域的业务行收归 B。

## 6. 明确不算通过的结论

- 只做了 A 的 Release，没有真实的 C/RUN 消费，不能宣称 A 闭环通过。
- A 自己写入了 Grant 或 Assignment，不能宣称授权分配已按基线完成。
- Grant 没有四眼，不能宣称本阶段授权治理通过。
- 撤权后受保护 Tool 调用没有重新经过 PDP，不能宣称撤权策略通过。
- 三层价值只用一个成功状态表示，不能宣称价值三层通过。
- 验收只在 mock 中完成，不能宣称集成闭环通过。
- 验收在生产执行，超出本基线的授权；本基线不要求、也不授予生产执行。
