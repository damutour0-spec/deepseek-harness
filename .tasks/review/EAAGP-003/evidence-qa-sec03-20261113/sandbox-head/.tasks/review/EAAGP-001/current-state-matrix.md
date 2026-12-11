# EAAGP-001 数字资产中心现状矩阵

- 状态：Draft，待 Manager／Architect 评审
- 基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 工作分支：`docs/EAAGP-001-asset-gap-design`
- 复核日期：2026-11-06
- 范围：REQ-AST-001～009，以及与资产目录、版本、Schema、本体、Variant、依赖图、候选资产直接相关的 UI、API、Service、Migration 和测试入口
- 配套文档：[差距分析](gap-analysis.md)、[目标架构设计包](architecture-design-package.md)

## 1. 阅读口径与证据边界

本矩阵只把本轮实际读取的代码、Migration、脚本和测试文件记为 **E0 静态复核证据**。**读取测试不等于执行测试**；本轮没有运行单元测试、API 测试、浏览器测试、Migration 演练、真实 DSH／模型／节点或企业外部系统验证。

证据等级沿用项目协作规范：

| 等级 | 本矩阵中的含义 | 本轮状态 |
| --- | --- | --- |
| E0 | 静态代码、测试代码、固定夹具或文档复核 | 已完成范围内的静态复核 |
| E1 | 隔离 PostgreSQL、API、浏览器、测试 CA 等受控动态验证 | NOT RUN |
| E2 | 真实 DSH、模型、节点和真实运行时消费验证 | NOT RUN |
| E3 | 企业外部身份、生产环境或长期故障验收 | NOT RUN，且不属于本设计任务可执行范围 |

历史归档中的通过记录只能说明当时的验收结论，不能替代当前基线复验。本矩阵中的“有”“支持”均表示代码路径上存在相邻或部分能力，不表示需求已验收。

## 2. 总体结论

| 需求 | 当前判断 | 主要已有基础 | 距目标闭环的核心差距 |
| --- | --- | --- | --- |
| REQ-AST-001 统一目录与详情 | 部分实现 | 六类工作区、创建、通用列表、定义与版本详情 | 服务端筛选、统一授权过滤、完整引用与审计视图缺失 |
| REQ-AST-002 草稿、冻结与摘要 | 部分实现 | Draft revision、冻结行锁、规范化摘要 | 数据库不可变兜底、冻结幂等、评估投影分离不足 |
| REQ-AST-003 版本生命周期与固定引用 | 部分实现 | 精确版本组包、拒绝浮点引用、定义级 deprecated | 版本级废弃、防删除约束、消费者权限校验缺失 |
| REQ-AST-004 Tool／Connector | 部分实现 | Tool 运行绑定、Schema、风险、固定夹具评估 | Connector 契约、秘密引用、差异建议、自动重评缺失 |
| REQ-AST-005 Schema 治理 | 部分实现，专业闭环缺失 | 通用 schema 存储、简化 JSON Schema 校验、通用 diff | 兼容方向、import 闭包、字段级本体绑定、证据化结论缺失 |
| REQ-AST-006 本体治理 | 部分实现 | 对象、链接、映射评审、确定性候选与物化 | 一等术语／关系／映射生命周期和破坏影响分析缺失 |
| REQ-AST-007 Variant | 部分实现 | parentVersionId、白名单 overlay、物化版本与来源 | 父版本约束、rebase、结构化冲突、物化幂等缺失 |
| REQ-AST-008 依赖与影响分析 | 部分实现 | 精确依赖边、循环检查、图与反向影响查询 | 授权图、关系语义、持久化证据、兼容性建议与降级标记缺失 |
| REQ-AST-009 运行候选资产 | 未实现目标闭环 | 旧 flywheel 晋升、样本和 Modeling 来源快照等相邻能力 | Candidate、脱敏、通用化、评审、回归门禁和普通发布链接入缺失 |

九条均不能据当前静态证据判定为“需求目标已完成”。其中 REQ-AST-009 存在旧能力，但旧能力不等于目标流程；REQ-AST-005／006 的 Studio 基础不能替代专业治理契约。

## 3. 逐项现状矩阵

### REQ-AST-001：统一数字资产目录、筛选与详情

**需求拆解**

1. 统一登记六类资产及必要来源元数据。
2. 目录按类型、名称、标签、负责人、状态等进行服务端筛选和稳定分页。
3. 详情展示版本、来源、引用、权限、评估与生命周期信息。
4. 所有列表、详情、引用和导出均执行租户及对象级授权。

**已有实现与 E0 证据**

- `governance/src/v1.ts:67-87` 提供资产创建、通用列表、定义和版本详情；列表只看到可选 `tenantId` 与游标，没有完整筛选契约。
- `console/src/components/platform/AssetPages.tsx:24-60,116-132` 有六工作区入口；名称、标签、owner、状态等筛选发生在浏览器已获取的前 100 条记录内，不是全量服务端目录查询。
- `governance/src/v1.ts:70-72` 的创建路径未完整接收请求中的 `tags/source/license`，登记元数据会丢失。
- `governance/src/asset-production.ts:167-221` 的图与影响接口可沿资产关系追溯至 RolePackage、Artifact、Release、Assignment，为“被谁使用”提供了基础。
- `governance/src/index.ts:55-83` 完成身份认证和租户成员加载，但资产路由没有接入统一 RBAC／ABAC PEP；`governance/src/policy.ts` 的 `/authz/check` 是独立查询，不构成这些路由的实际执行点。
- `console/src/api.ts`、`console/src/hooks.ts`、`console/src/shared-assets.ts` 和平台组件注册已存在，可增量扩展而非另建目录应用。

**差距**

- 筛选发生在客户端局部数据中，结果不完整，且翻页、排序、总数、空态语义不统一。
- Variant 列表和图查询存在跨租户读取面；未授权对象可能通过详情、引用或错误差异泄露存在性。
- 详情缺少统一的版本、权限、评估、审计和完整消费引用视图。
- 请求中的来源、许可和标签没有可靠持久化，kind 大小写也未统一规范化。
- 各工作区加载、失败、无权限、空态、部分降级、异步进度和 requestId 展示不一致。

**已读取的测试／脚本**

`console/scripts/validate-assets.mjs`、`console/scripts/validate-asset-production.mjs`、`governance/scripts/asset-production-smoke.mjs`、`governance/scripts/asset-production-formal.mjs`、`governance/scripts/test-ui-runtime.mjs`。本轮仅阅读，全部动态结果 NOT RUN。

**本轮未复验**

真实分页结果、跨租户响应、浏览器筛选与七类状态、历史引用完整性、Metadata 实际落库。

### REQ-AST-002：Draft、冻结、不可变版本与内容摘要

**需求拆解**

1. Draft 可并发安全编辑，冻结后内容和语义不可变。
2. 规范化内容生成稳定摘要，重复冻结有确定幂等结果。
3. 生命周期状态与评估等可变投影分离。
4. 不可变性不能仅靠应用约定，数据库应有最后防线。

**已有实现与 E0 证据**

- `governance/src/asset-production.ts:228-254` 有 Draft revision 乐观锁和冻结行锁。
- `governance/src/compiler.ts:12-29` 实现规范化 JSON 与 SHA-256；`governance/src/asset-production.ts:51-85` 生成版本及 digest。
- Migration `governance/db/migration-v31-asset-production.sql` 已建立资产定义、版本、Variant、依赖等基础表。
- 现有模型可以区分 Draft 与已物化 AssetVersion，为不可变发布链提供基础。

**差距**

- 未看到禁止 AssetVersion 内容 UPDATE／DELETE 的数据库触发器；直接 SQL 或未来代码路径可绕过服务约定。
- `eval_status` 等字段仍在版本上原地更新，内容、状态和评估投影边界不清。
- 冻结缺少按规范化输入 digest 的唯一约束与完整幂等返回契约。
- 通用幂等只按全局 key 保存首个成功响应，没有请求摘要及 actor／tenant／method／route 作用域；同 key 不同载荷不会按规定稳定冲突。
- 并发冻结、直接 SQL 篡改、进程重试和失败重试均未在本轮动态复验。

**已读取的测试／脚本**

`governance/scripts/asset-production-smoke.mjs`、`governance/scripts/asset-production-formal.mjs`、`governance/scripts/test-runtime.mjs`。本轮仅阅读，全部动态结果 NOT RUN。

**本轮未复验**

双写冲突、并发冻结、同内容重复冻结、数据库 UPDATE／DELETE 拒绝、摘要跨进程一致性。

### REQ-AST-003：版本生命周期、废弃与固定引用

**需求拆解**

1. 生产消费者只能固定不可变版本，不得使用 latest／stable 等浮动引用。
2. 支持版本级 deprecated，并阻止新的生产引用，不破坏历史复现。
3. 已被引用的版本不得物理删除。
4. 组包和运行时消费都需执行租户、共享授权与对象权限检查。

**已有实现与 E0 证据**

- 冻结及 RolePackage 创建使用精确 AssetVersion；`governance/src/asset-production.ts:228-254` 和相关组包路径拒绝 latest／stable。
- RolePackage 组包要求资产已评估且定义为 active，体现生产准入门禁。
- 当前路由中未看到资产物理删除入口，Definition 有 deprecated 状态。

**差距**

- 缺少版本级 deprecate API、原因、时间、操作者、替代版本和审计。
- 数据库没有“已被引用版本禁止删除”的兜底约束；无路由不等于数据不可能被删除。
- `governance/src/v1.ts:149-190` 组包未完整校验资产与 Role 的租户、显式共享和对象权限；目录可见性也不能代替消费授权。
- Definition 状态与 Version 生命周期混合，无法准确表达“定义仍活跃、某版本停止新用”。
- 历史包、Release、Assignment 在版本废弃后的保持与重新发布行为未形成统一契约。

**已读取的测试／脚本**

`governance/scripts/asset-production-formal.mjs`、`governance/scripts/asset-production-smoke.mjs`、`governance/scripts/test-runtime.mjs`。本轮仅阅读，全部动态结果 NOT RUN。

**本轮未复验**

非法浮动引用、废弃后新组包、历史组包复现、跨租户组包、已引用版本删除、历史引用持久性。

### REQ-AST-004：Tool／Connector 资产与运行绑定

**需求拆解**

1. Tool 具有版本化输入输出 Schema、风险、运行绑定和可复验证据。
2. Connector 只保存 secretRef 等引用，不保存秘密原文，并明确数据范围与健康分层。
3. 自动发现只形成差异建议，不直接改生产资产。
4. 不兼容 Schema 或风险提升必须触发重新评估和必要审批。

**已有实现与 E0 证据**

- Tool Studio 已有 `runtimeToolName`、输入输出 Schema、风险与固定夹具。
- `governance/src/compiler.ts:33-59` 让构建和评估共用不可变 Tool 运行绑定，减少“评估一个、运行另一个”的偏差。
- 冻结路径有有限键名／私钥模式秘密扫描。
- `governance/src/connectors.ts` 有 name、type、endpoint、status、heartbeat 等基础字段。
- `governance/scripts/asset-production-smoke.mjs` 使用 `externalSystemCalled=false`、`modelInvoked=false` 的固定夹具，适合作为确定性 E0／E1 证据，而不是生产外部系统验收。

**差距**

- Connector 缺少 secretRef、数据范围、健康分层、发现快照、差异建议和采纳工作流。
- 秘密检测覆盖有限，敏感原文的读取、导出和审计权限没有单独边界。
- Schema 不兼容、运行绑定变化和风险提升没有统一重评触发器与状态机。
- 固定夹具未证明真实 Tool、模型、节点或外部 Connector 可用。
- Tool／Connector 与 Studio、RolePackage 的跨租户及对象权限未闭合。

**已读取的测试／脚本**

`governance/scripts/asset-production-smoke.mjs`、`governance/scripts/asset-production-formal.mjs`、`governance/scripts/test-runtime.mjs`、`console/scripts/validate-studios-ui.mjs`、`mcp-connectors/README.md`。本轮仅阅读，动态与真实外部调用 NOT RUN。

**本轮未复验**

秘密拦截覆盖率、真实 runtimeBinding 消费、Connector 发现、健康检查、风险提升阻断和重评。

### REQ-AST-005：Schema 导入、兼容与字段级本体绑定

**需求拆解**

1. Schema 有专业详情、来源、版本化验证器和验证证据。
2. 支持精确 import 闭包、循环路径、结构化 path diff。
3. 按使用方向计算 backward／forward／full 兼容性，并返回机器可读结论。
4. 字段绑定精确到 termVersionId 与 sourcePath，绑定变化可追踪。

**已有实现与 E0 证据**

- 通用 `asset_version.schema` 与简化 JSON Schema 子集校验可以保存和检查基础结构。
- 通用 UI flatten diff 能展示部分结构差异。
- `sourcePath` 可作为通用依赖字段保存。
- `ontology/src/types.ts`、`ontology/src/validator.ts`、`ontology/README.md` 提供独立的本体骨架；`docs/assets/asset.schema.json` 提供资产文档 Schema。

**差距**

- 缺少 `schema_details`、兼容方向、使用方向、validatorVersion、结构化兼容结论和证据持久化。
- 没有专项 import 解析、精确版本闭包、循环完整路径和导入失败的部分结果语义。
- 独立 `ontology/src/validator.ts` 未接入治理 Schema 兼容链，不能视为已完成专业校验。
- 字段级本体绑定没有一等 API／表，sourcePath 通用字段不足以表达绑定版本和生命周期。
- 新增必填字段、类型收窄、删除字段等变更缺少方向性兼容与消费影响联动。

**已读取的测试／脚本**

`console/scripts/validate-assets.mjs`、`console/scripts/validate-asset-production.mjs`、`governance/scripts/asset-production-smoke.mjs`、`ontology/README.md`。本轮仅阅读，动态校验 NOT RUN。

**本轮未复验**

复杂 JSON Schema、import 循环、兼容矩阵、错误 path、字段绑定持久化、性能上限和部分降级。

### REQ-AST-006：本体术语、关系、映射与候选物化

**需求拆解**

1. 术语具有稳定 URI 和精确版本，支持 deprecated＋replacedBy。
2. 关系定义 domain／range／基数等约束，破坏变更有影响分析。
3. 映射经过评审，自动候选不能直接成为生产硬依赖。
4. import 有精确版本、闭包和循环处理。

**已有实现与 E0 证据**

- `governance/src/domain-studios.ts`、`governance/src/studio-validation.ts` 提供 Ontology 对象命名、链接、权限点、映射人工评审和持久化。
- Modeling 提供确定性候选、评审后物化；`console/src/components/platform/OntologyWorkspace.tsx`、`AuthoringStudios.tsx`、`useStudio.ts` 提供相应工作区。
- `ontology/src/types.ts`、`ontology/src/validator.ts` 是独立类型与校验骨架。

**差距**

- 缺少一等 `ontology_details/terms/relations/mappings` 模型与统一版本链，现有 Studio 对象不能完整替代 REQ-AST-006。
- 稳定 URI 全生命周期、版本级 `deprecated+replacedBy`、替代有效性和历史映射保持未闭合。
- import 版本闭包、循环、domain／range／基数破坏影响与消费建议未闭合。
- “自动候选不得成为硬依赖”主要依赖 Studio 校验，不是统一资产依赖契约。
- 知识文档和快照原文 GET 缺少对象级权限；Knowledge 检索 principal 由请求体提供，是固定 ACL 测试入口，不是真实服务端 PEP。

**已读取的测试／脚本**

`governance/test/studio-validation.test.mjs`、`governance/scripts/domain-studios-smoke.mjs`、`console/scripts/validate-studios-ui.mjs`、`governance/scripts/test-ui-runtime.mjs`、`ontology/README.md`。本轮仅阅读，所有测试 NOT RUN。

**本轮未复验**

术语废弃替代、关系破坏、映射评审持久性、候选污染阻断、文档越权、真实本体 import。

### REQ-AST-007：Variant、rebase、冲突与确定性物化

**需求拆解**

1. Variant 只允许适用于可安全覆盖的资产类型和字段。
2. parentVersionId 必须属于同一 AssetDefinition、同租户或明确共享且类型允许。
3. 支持显式 rebase、revision 前置条件和结构化冲突。
4. 相同规范化输入物化到同一结果，且完整保存来源和规则版本。

**已有实现与 E0 证据**

- `governance/src/v1.ts:124-134` 固定 parentVersionId。
- `governance/src/asset-production.ts:266-281` 有白名单、物化新 AssetVersion、来源 Variant／revision 和 materializerVersion。
- 顶层浅合并与规范化 digest 为确定性生成提供基础。

**差距**

- 创建时未完整校验 parent 是否属于同一 asset、允许类型、同租户或有效共享；静态路径甚至允许对 Tool 派生。
- 仅顶层浅合并，没有嵌套 mergeRules、rebase、结构化冲突和 Variant diff。
- Variant 编辑 revision、物化幂等键与“同输入返回同版本”契约不完整。
- 相同内容可得到相同 digest，不代表重复物化不会创建多条版本记录。
- 父版本撤权、废弃或 rebase 后的消费者影响与审计未闭合。

**已读取的测试／脚本**

`governance/scripts/asset-production-smoke.mjs`、`governance/scripts/asset-production-formal.mjs`、`console/scripts/validate-asset-production.mjs`。本轮仅阅读，动态结果 NOT RUN。

**本轮未复验**

跨资产父版本、非法 Tool Variant、并发 rebase、冲突 payload、重复物化、撤权后的物化。

### REQ-AST-008：依赖图、闭包与影响分析

**需求拆解**

1. 区分硬、弱、派生等关系，并采用相应循环和闭包策略。
2. 图和影响分析必须先做授权过滤，不得借反查泄露对象。
3. 持久化只读分析快照，带依赖摘要、兼容证据、建议动作和范围标记。
4. 大图需限制深度／节点并明确 partial／truncated。

**已有实现与 E0 证据**

- 资产依赖使用精确版本边，已有存在性、同租户、deprecated 和通用循环检查。
- `governance/src/asset-production.ts:167-221` 提供图和反向影响查询，可追溯 RolePackage、Artifact、Release、Assignment。
- 图查询是只读路径，具备形成影响分析原型的基础。

**差距**

- 未按 hard／weak／derived 区分循环、传递闭包和生产准入门禁。
- 没有显式跨租户共享和对象 PEP；图查询读取全表，可能向调用者暴露其他租户节点或关系。
- 缺少持久化 `analysisId`、`dependencySnapshotDigest`、兼容结论、建议动作、snapshotAt、partial／truncated。
- 图限取 5000 边，影响分析缺少完整授权范围与统一降级语义；截断不能被表达为“无影响”。
- 影响分析只给结构结果，没有与 Schema／本体兼容验证、重评和发布审批形成证据闭环。

**已读取的测试／脚本**

`governance/scripts/asset-production-smoke.mjs`、`governance/scripts/asset-production-formal.mjs`、`governance/scripts/test-runtime.mjs`、`console/scripts/validate-asset-production.mjs`。本轮仅阅读，动态结果 NOT RUN。

**本轮未复验**

授权过滤、跨租户反查、5000 边以上截断、环路径、快照无副作用、兼容性建议和 Assignment 末端影响。

### REQ-AST-009：TaskRun 到候选资产的受控晋升

**需求拆解**

1. 从真实 TaskRun 形成独立 Candidate，保留 sourceTaskRunId 和来源摘要。
2. 候选经过脱敏、通用化、人工评审与回归证据。
3. 全部证据通过后才能进入普通资产发布链，不能一键生产发布。
4. 来源删除、撤权、敏感信息和不可复现运行均有明确处理。

**已有实现与 E0 证据**

- `governance/src/flywheel.ts` 的旧 `/flywheel/promote` 仅将 `source_run_id` 写入旧 `skill` 表。
- `governance/src/samples-v1.ts` 是评测样本能力。
- Modeling 有来源快照和候选评审的相邻交互。

**差距**

- 旧晋升未创建 AssetDraft／AssetVersion，也没有独立 Candidate 状态机。
- 缺少脱敏证据、通用化结果、评审记录、回归门禁和进入统一资产发布链的交接。
- 评测样本不是候选资产；Modeling 来源快照不等于 REQ-AST-009 的 `sourceTaskRunId`。
- 没有来源权限继承、撤权、来源删除和敏感信息复检策略。
- 因此本条应记为“有相邻旧能力，但不满足目标闭环”，而非“已完成基础版本”。

**已读取的测试／脚本**

`governance/scripts/test-runtime.mjs`、`governance/scripts/asset-production-smoke.mjs`、`governance/scripts/domain-studios-smoke.mjs`。本轮仅阅读，动态结果 NOT RUN。

**本轮未复验**

真实 TaskRun 来源、脱敏、回归、重复晋升、评审历史、普通资产链交接和来源撤权。

## 4. 跨需求共性缺口

### 4.1 权限与审计

- 资产路由只有身份和租户成员上下文，没有统一执行中的 PDP／PEP；独立 `/authz/check` 不会自动保护资产接口。
- 租户参数可作选择器，但 actor、租户成员与授权决定必须来自服务端，不能信任请求体 principal。
- 图、Variant、Studio 原文、组包和候选资产均可能绕开目录边界，需在每个实际读写位置接入 PEP。
- `governance/src/audit.ts` 当前只导出 `run_ledger`／`authz_log`；未看到资产、Variant、评审、导出等完整审计写入。
- Migration 缺少完整租户复合外键；`asset_dependencies` 甚至没有 source／target 版本外键，Variant 也缺 same-asset 数据库约束。

### 4.2 类型与并发契约

- kind 未统一规范化：注册 UI 可写 `Schema`，冻结检查只认小写 `schema`；Modeling 写 `sourceModel`，校验器判断 `sourcemodel`。必须以共享 canonical enum 和持久化规范化消除分叉。
- Modeling candidate PUT 没有请求 revision 前置条件，SQL 更新也无 revision 条件，存在丢失更新风险。
- Studio 评审采用 UPSERT 覆盖当前决定，不等于完整追加历史；目标设计需区分当前投影与不可变事件。
- 通用幂等缺少请求摘要和多维作用域，不能支撑冻结、物化等关键写操作。

### 4.3 UI、规模与可观测性

- 目录缺服务端筛选翻页；专业 Schema、Variant rebase、版本废弃、审计和影响分析工作区不足。
- 加载、空、失败、无权限、部分降级、异步进度与 requestId 没有统一规范。
- 图和影响分析需要服务端预算、截断标记、可重试异步任务及依赖快照摘要，不能仅靠浏览器全量渲染。
- 所有性能数字目前只能作为建议目标，需容量评审和 E1／E2 压测后确认。

## 5. 与 EAAGP-002／003 的边界

- EAAGP-001 定义资产目录、版本、权限调用点、关系和影响证据；不接管 EAAGP-002 的 RolePackage 全生命周期实现。
- EAAGP-002 必须消费精确 versionId、contentDigest、kind、tenant、status、依赖闭包／digest、评估证据和消费授权；创建 RolePackage 时再次执行对象 PEP，不信任目录可见性。
- EAAGP-003 提供统一 PDP／PEP 适配器和 decision 证据契约；EAAGP-001 负责在目录、详情、图、导出、冻结、物化、组包前置检查和 Studio 原文等实际位置调用。
- 在上述跨域契约正式批准前，本包只提出 proposed 接口，不宣称对端已实现或已验收。

## 6. 结论处理建议

1. 以[差距分析](gap-analysis.md)中的 P0 安全与不可变项为实施前置。
2. 以[目标架构设计包](architecture-design-package.md)统一对象、API、Migration 和权限不变量。
3. 以[实施切片](implementation-slices.md)按完整业务闭环串行修改共享文件。
4. 以[验收计划](acceptance-plan.md)补齐 E1／E2；本设计任务不声称任何动态验收通过。
