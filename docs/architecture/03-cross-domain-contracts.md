# 跨主线契约清单

| 项 | 内容 |
|---|---|
| Baseline ID | AC-BASELINE-2026-12-09 |
| Version | 1.0.1 |
| Status | **FROZEN** |
| 确认日期 | 2026-12-09 |
| 勘误 | 1.0.1（2026-12-12）。依据 [ADR-0023](../adr/0023-baseline-six-asset-classes.md)（accepted，Owner / Human）。只改 §2 Asset 的资产类别名单。`asset/1.0` 契约版本不因本次勘误改变。1.0.0 原文保留在 [00-architecture-baseline.md](00-architecture-baseline.md) §8。这是分类勘误，不表示六类已经完成 |
| 架构决策负责人 | Human |
| 领域 Owner | **A** 资产生产化（Asset / Release）；**B** 安全治理与 Runtime 基础（Principal / Decision / Approval / Action Registry / 审计契约 / 幂等契约）；**C** 资产消费与业务价值验证（RolePackage 消费发布、Listing / Application / Grant、价值观察）；**RUN** 执行（Assignment、装载、TaskRun、运行证据） |
| 适用范围 | Asset、Release、Identity、Authorization、Approval、Runtime、Audit、Idempotency 八份跨主线契约的版本、Owner、消费者、兼容性与验收证据。不含线级载荷和错误码表。 |
| 已知未决事项 | 受保护操作全量清单、撤权收尾算法、指标阈值、生产准入、六类扩展字段、Gap Assessment。见 [00-architecture-baseline.md](00-architecture-baseline.md) §6。 |
| 决策记录 | [ADR-002](decisions/ADR-002-a-c-b-run-boundaries.md)；类别勘误见 [ADR-0023](../adr/0023-baseline-six-asset-classes.md) |

> **冻结的是架构基线和验收标准，不是代码实现。** 后续修改必须关联 ADR，不得直接修改已冻结的架构原则。Gap Assessment 若发现代码与基线冲突，记录差距并提出修正，不迁就现有实现改基线。

所有权与调用链见 [02-domain-ownership-and-integration.md](02-domain-ownership-and-integration.md)。验收场景见 [01-acceptance-criteria.md](01-acceptance-criteria.md)。

## 1. 共用规则

八份契约都使用基线版本 `1.0`，确认日期 2026-12-09。版本号写在每份契约上，便于单独引用。

### 1.1 兼容性

下列规则是下限。单份契约可以加严，不可以放宽。

1. 契约版本由该契约的 Owner 发布。消费者标明自己依赖的版本，不静默消费未声明的版本。
2. 同一主版本内，Owner 可以追加不改变既有必填语义的可选字段。追加不得放宽拒绝条件。
3. 安全关键字段不适用「看不懂就忽略然后放行」。租户、主体、委托、Digest、Decision、审批主体、幂等冲突都属于安全关键字段。无法解释时失败关闭。
4. 改变 Owner、版本 ID 的铸造者、四眼主体规则、撤权后的 PDP 复检、幂等的有效结果语义，属于破坏性变更。破坏性变更升主版本，并必须另开 ADR。
5. 版本 ID 各领域自管。消费者引用上游 ID，不重编号。
6. 消费者不维护契约的私有分叉。实现与契约冲突时记入 Gap Assessment，不改契约去迁就实现。

### 1.2 证据的共同要求

每份契约的验收证据都要能在真实集成环境或隔离 LAB 中取得，调用的是真实服务、真实身份和真实策略。不要求直接在生产执行。局部测试可以通过契约的单元行为，但不能代替该契约的集成验收。

证据至少包含：环境标签（`integration` 或 `lab`）、Tenant、相关版本 ID、Digest（若该契约涉及内容）、Human Actor / Agent/Runtime Principal / Enterprise Service Identity、委托、Decision 或拒绝原因。

## 2. Asset

| 项 | 内容 |
|---|---|
| 契约 ID | `asset` |
| 版本 | `asset/1.0` |
| Owner | A |
| 消费者 | C、RUN。B 校验公共字段与租户，不拥有资产行 |
| 目的 | 让六类 Studio 资产以同一身份、版本和生命周期被引用 |

必填公共字段：Asset ID、Type、Version、Status、Owner、Tenant、Digest、Lifecycle。

类型化扩展字段按 Type 定义。Skill、Tool、Knowledge、Context、Ontology、Schema 共享统一生命周期和版本体系。不要求六类资产完全相同的配置结构。扩展字段不得替代上述公共字段，不得成为第二套版本号。Connector 不是资产类别，保留为交付通道（Manifest `entry.delivery` 的 `CONNECTOR`，以及 `mcp-connectors/` 接入目录）。1.0.0 原文保留在 [00-architecture-baseline.md](00-architecture-baseline.md) §8。本段是分类勘误，不表示六类已经完成生产化，也不改 `asset/1.0` 的契约版本。

版本 ID 由 A 铸造。冻结后的 Version 与 Digest 不再改写。新内容铸造新 Version。

兼容性：可以在 `asset/1.0` 内为某个 Type 追加可选扩展字段。不得为某一类资产取消公共字段，不得给某一类资产单独的生命周期词表。生命周期词表的替换属于破坏性变更。

验收证据：

- 至少两类资产都带齐八个公共字段，且扩展字段彼此不同；
- 冻结后的改写尝试被拒绝，原 Digest 保持不变；
- C 与 RUN 引用的是 A 铸造的 Version，而不是消费者自己的编号；
- 负向 N3（Digest 不一致拒绝）在引用该资产时成立。

本契约不包含 Grant、Assignment 和审批结果。

## 3. Release

| 项 | 内容 |
|---|---|
| 契约 ID | `release` |
| 版本 | `release/1.0` |
| Owner | A |
| 消费者 | C、RUN |
| 目的 | 发布一组已冻结资产版本，供消费与装载引用 |

Release 只引用已冻结的 Asset Version 与 Digest，并带上 Tenant、Release 自己的版本 ID、状态。依赖必须闭合：缺依赖、未冻结版本、未经受控审批，都不能成为可消费 Release。

A 只产出 Release。Release 不分配授权，不创建 Assignment。

兼容性：可以追加可选的发布说明字段。不得把 Runtime 私有配置写成 Release 的必填可消费条件，否则「跨 Runtime 可用」不再成立。改变 Digest 算法或允许发布未冻结版本，属于破坏性变更。

验收证据：

- 成功的 Release 能列出每个 Asset Version 与 Digest，并指向受控审批；
- 未批准发布阻断（N1）成立，下游没有可引用的有效 Release；
- C 的 RolePackage 钉住的是这份 Release 的版本 ID 与 Digest；
- RUN 装载时重新比较 Digest。

## 4. Identity

| 项 | 内容 |
|---|---|
| 契约 ID | `identity` |
| 版本 | `identity/1.0` |
| Owner | B |
| 消费者 | A、C、RUN |
| 目的 | 让每一次跨域动作都能区分人、执行主体和服务账号 |

三种身份关系：

| 关系 | 契约语义 |
|---|---|
| Human Actor | 实际发起人。有人发起时不得为空 |
| Agent/Runtime Principal | 代理或 Runtime 的执行主体，与 Human Actor 分开 |
| Enterprise Service Identity | 企业服务账号。可以作为调用凭证 |

委托执行关系可审计：谁委托哪一个 Principal，在哪一次调用上生效。委托由服务端已验证的上下文确定。调用方自行声明的委托与已验证上下文不一致时，拒绝。

不因企业服务账号丢失实际发起人。服务账号调用同时留下 Enterprise Service Identity 和实际发起人。没有人类发起人时，实际发起人显式为空，不得把服务账号写入 Human Actor。

Principal 的种类与标识由 B 统一。各领域不维护另一套主体目录。

兼容性：可以追加可选的认证方法说明。不得合并三种身份字段，不得允许消费者用本地账号映射覆盖 B 的 Principal。改变「服务账号必须保留实际发起人」属于破坏性变更。

验收证据：

- 一次由人发起、经 Runtime 执行、使用企业服务账号调用工具的记录，三字段同时存在且互不相同；
- 委托与已验证上下文不一致时被拒绝，没有有效业务结果；
- 非授权 Principal 拒绝（N5）能指出是哪一个 Principal；
- 跨租户拒绝（N4）在身份所属 Tenant 与资源 Tenant 不一致时成立。

本契约不规定令牌格式、密钥算法或有效期。那些实现参数与本契约冲突时记入 Gap Assessment。

## 5. Authorization

| 项 | 内容 |
|---|---|
| 契约 ID | `authorization` |
| 版本 | `authorization/1.0` |
| Owner | B，拥有 Decision 语义 |
| 消费者 | C、RUN。A 只验证下游消费结果，不消费本契约来分配授权 |
| 目的 | 回答这一次动作现在是否允许 |

Decision 引用：Principal、Tenant、已注册的 Action、目标版本与 Digest、相关 Grant（若是消费或执行）。Decision 只对这一次有效。它不创建 Grant，不创建 Assignment，不发布 Release。

业务事实的位置：

- Grant 归 C。本阶段 Grant 全部强制四眼之后，C 才把 Grant 标为有效。
- Assignment 归 RUN。RUN 只绑定仍然有效的 Grant。
- A 不拥有授权分配。

撤权后，运行中 TaskRun 的后续每次受保护 Tool 调用也应重新经 PDP 检查。安全收尾由明确策略决定，不依赖 Runtime 自行判断。策略标识出现在撤权之后的 Decision 上。失效 Grant 阻断新的执行（N2）。

兼容性：可以追加可选的策略说明字段。不得允许「有效 Grant 即跳过本次 Decision」，不得允许 Runtime 在没有 Decision 的情况下选择收尾动作。这些放宽属于破坏性变更。

验收证据：

- 有效路径上，Grant、Assignment、TaskRun、Decision 四者的 ID 都能对上同一次消费；
- 失效 Grant 的执行请求被拒绝，且没有新的有效 TaskRun；
- 撤权发生在 TaskRun 运行期间时，下一次受保护 Tool 调用有一条新的 PDP Decision；
- 该 Decision 引用明确的收尾策略，而不是 Runtime 自选原因；
- A 的写模型里没有这次 Grant 或 Assignment。

## 6. Approval

| 项 | 内容 |
|---|---|
| 契约 ID | `approval` |
| 版本 | `approval/1.0` |
| Owner | B |
| 消费者 | A（受控发布）、C（Grant，以及被登记为受保护的消费动作） |
| 目的 | 在受保护操作生效前，留下可区分主体的批准 |

规定的受保护操作强制四眼。四眼是两名不同主体的批准。同一主体的第二票失败。申请人不得作为批准人完成四眼（N7）。

本阶段 Grant 全部强制四眼，这是当前阶段验收要求，不是「等高风险才四眼」的可选项。

普通内部操作不必全部纳入审批体系。未被策略列为受保护操作的内部步骤，不因为本契约而自动变成四眼。一旦某个 Action 被列为受保护操作，它必须先在 Action Registry 注册，再按四眼审批。

审批通过不等于 Release 已经存在，也不等于 Grant 已经有效。A 在审批通过后才发布。C 在四眼通过后才把 Grant 写为有效。

兼容性：可以把新的受保护操作登记进策略，只要仍满足四眼且 Action 已注册。不得把本阶段的 Grant 降为单人批准。降低主体数量属于破坏性变更。

验收证据：

- 一笔 Grant 的两名批准人不同，且都不是申请人；
- 同主体第二票失败，Grant 不进入有效状态；
- 未批准的发布被阻断（N1）；
- 一份普通内部操作的证据说明它不在受保护清单内，因此没有被要求四眼。该清单的全量内容仍是未决事项，测试只覆盖已登记项和全部 Grant。

## 7. Runtime

| 项 | 内容 |
|---|---|
| 契约 ID | `runtime` |
| 版本 | `runtime/1.0` |
| Owner | RUN 拥有执行事实。B 拥有其中必须调用的策略检查点 |
| 消费者 | C（价值与 BusinessOutcome）、A（运行反馈）、B（核对检查点是否发生） |
| 目的 | 在授权与策略之下装载固定版本并执行，交回可追溯的运行事实 |

RUN 的事实包括 Assignment、Manifest/Load 的期望与观测、TaskRun、运行证据。Assignment 引用 C 的 RolePackage Release、C 的 Grant 和 A 的 Digest。客户端不能把观测状态声明成已就绪；就绪来自期望与观测的一致。

每次受保护 Tool 调用的顺序见 [02-domain-ownership-and-integration.md](02-domain-ownership-and-integration.md) §4.4。Runtime 在 Decision 允许之后执行。

撤权后的运行中 TaskRun 不获得豁免。后续每次受保护 Tool 调用重新经 PDP 检查。安全收尾执行的是 Decision 所引用的明确策略。Runtime 不自行判断。

运行反馈指向产生它的 Version 与 TaskRun。A 用反馈开启新版本。RUN 不改写 A 的已冻结版本。

兼容性：可以追加可选的运行度量。不得增加「撤权后跳过 PDP」的模式，不得让 Runtime 私有配置成为 Release 的必填字段。跨 Runtime 可用指本契约可以被 Runtime 实现消费；本步不要求第二个生产 Runtime。

验收证据：

- Assignment、装载、TaskRun 引用同一 Digest；
- Digest 不一致时拒绝（N3），没有降级执行；
- 撤权后的下一次受保护 Tool 调用有 PDP Decision 和策略 ID；
- 反馈被 A 读到时，原 Version 的 Digest 未变；
- 环境是真实集成环境或隔离 LAB，身份和策略是真实的。

## 8. Audit

| 项 | 内容 |
|---|---|
| 契约 ID | `audit` |
| 版本 | `audit/1.0` |
| Owner | B，拥有必填字段与不可改写规则 |
| 消费者 | A、C、RUN、Human 复核 |
| 目的 | 让资产、批准、授权、执行和拒绝都能按同一种身份关系被复核 |

每条审计至少包含：时间、Tenant、动作、对象版本 ID、Digest（涉及内容时）、Decision 或拒绝原因、Human Actor、Agent/Runtime Principal、Enterprise Service Identity、委托。产生该业务事实的领域写入并保存这条审计。B 不把 Asset、Grant、TaskRun 的业务行收归己有。

已写入的审计不因后续撤权、回滚或新版本而被改写。回滚和撤权追加新的审计。

兼容性：可以追加可选的关联 ID。不得删除三种身份字段中的任何一个，不得允许事后改写。这些都属于破坏性变更。

验收证据：

- A 的 Release、C 的 Grant、RUN 的 TaskRun 各能取出一条满足必填字段的审计；
- 使用企业服务账号的调用同时含有服务身份和实际发起人；
- 负向拒绝同样有审计，并且能看出没有新的有效业务对象；
- 回滚或撤权之后，原审计仍在，新事件是追加记录。

## 9. Idempotency

| 项 | 内容 |
|---|---|
| 契约 ID | `idempotency` |
| 版本 | `idempotency/1.0` |
| Owner | B，拥有语义 |
| 消费者 | A、C、RUN 的全部产生有效业务结果的写路径 |
| 目的 | 让重复请求和并发请求不产生重复有效业务结果 |

语义：

| 情况 | 结果 |
|---|---|
| 同一键、同一业务载荷，重复提交 | 返回第一次的有效结果，不产生第二个有效对象 |
| 同一键、同一业务载荷，并发提交 | 只留下一个有效对象 |
| 同一键、不同业务载荷 | 冲突拒绝，不产生第二个有效结果，也不覆盖第一个 |
| 不同租户使用了相同的调用方键 | 视为不同键。不得跨租户折叠 |

幂等事实归各领域：A 保存 Release 写路径的事实，C 保存 Grant 与 RolePackage 写路径的事实，RUN 保存 Assignment 与 TaskRun 写路径的事实。键的比较规则由本契约统一。各领域不发明「重复提交可以再插一行有效记录」的例外。

本契约不承诺分布式绝对 exactly-once。消息可以至少送达一次，调用可以重试。领域事实层负责收成一次有效业务结果。

兼容性：可以在键中追加领域内的可选维度，只要租户、操作和调用方键仍然参与区分，且追加不会把两个租户折叠到一起。删除租户维度，或把语义改成绝对 exactly-once 承诺，属于破坏性变更。

验收证据：

- 重复提交不产生重复对象（N6）：两次响应指向同一个 Release、同一个 Grant 或同一个 TaskRun；
- 并发重复提交同样只有一个有效对象；
- 同键不同载荷得到冲突，第一个对象保持原样；
- 跨租户相同调用方键得到 N4 的拒绝或两个租户各自的对象，不会合成一个跨租户对象；
- 证据写明这是有效结果层面的一次，不是传输层绝对一次。

## 10. 契约与验收场景的对应

| 场景 | 主要契约 |
|---|---|
| N1 未批准发布阻断 | Release、Approval |
| N2 失效 Grant 阻断 | Authorization、Runtime |
| N3 Digest 不一致拒绝 | Asset、Release、Runtime |
| N4 跨租户拒绝 | Identity、Authorization、Idempotency |
| N5 非授权 Principal 拒绝 | Identity、Authorization |
| N6 重复提交不产生重复对象 | Idempotency |
| N7 四眼同主体失败 | Approval、Authorization |

撤权后的 PDP 复检同时使用 Authorization 与 Runtime。三种身份同时使用 Identity 与 Audit。
