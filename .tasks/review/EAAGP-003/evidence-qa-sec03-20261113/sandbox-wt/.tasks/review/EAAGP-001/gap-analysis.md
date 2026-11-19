# EAAGP-001 数字资产中心差距分析

- 状态：Draft，待 Manager／Architect 评审
- 基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 输入：[现状矩阵](current-state-matrix.md)
- 输出关系：目标方案见[架构设计包](architecture-design-package.md)，实施顺序见[实施切片](implementation-slices.md)
- 证据口径：本轮 E0 静态复核；动态测试、真实系统与生产验收均 NOT RUN

## 1. 差距分级原则

本分析按风险和闭环依赖排序，而不是按九条需求机械排序：

- **P0：实施前置。** 可能泄露跨租户或敏感数据、破坏不可变历史，或使后续功能建立在错误信任边界上。未关闭前不应把相关能力标记为生产可用。
- **P1：核心业务闭环。** 决定 REQ-AST 专业治理能力是否真实成立，包括 Schema、本体、Variant、消费者约束和候选资产。
- **P2：规模化与体验完整性。** 在核心契约稳定后完善目录效率、专业 UI 状态、可观测性和大结果降级；其中影响安全的降级不能降为可选项。

每项区分三类处理：

- **工程实施项**：EAAGP-001 后续开发切片可直接承担。
- **跨域契约项**：需 EAAGP-002／003 或 Manager／Architect 对齐后实施。
- **Human 决策项**：涉及共享、废弃、敏感数据或生产准入政策，不由设计 Agent 自行决定。

## 2. P0：权限边界与不可变历史

### GAP-P0-01 资产路由没有实际对象 PEP

**现状证据**：`governance/src/index.ts` 加载身份和租户成员；`governance/src/policy.ts` 提供独立授权查询；资产路由未在实际读写点统一调用。

**风险**：列表、详情、Variant、图、影响分析、组包、导出和 Studio 原文各自形成越权入口。仅隐藏前端按钮无效；仅验证 tenantId 也不足以保护对象。

**目标差距**：

1. EAAGP-003 提供统一 PDP／PEP 适配器、policyVersion 和 decisionId。
2. EAAGP-001 在所有资产实际读写点调用，并区分 filter、read、write、freeze、deprecate、share、export、materialize、consume 等 action。
3. 列表先按可见范围过滤；未授权详情、反查和错误响应避免泄露对象存在性。
4. 允许和拒绝都记录 requestId、decisionId、actor、tenant、object、action、policyVersion；审计不得记录秘密原文。

**分类**：跨域契约＋工程实施；切片 S1 为首个闭环，后续切片不得绕过。

### GAP-P0-02 跨租户共享与消费授权没有显式模型

**现状证据**：依赖边有部分同租户检查，Variant 和图存在全局读取面，RolePackage 创建未完整校验资产与 Role 的租户／对象权限。

**风险**：同租户校验被局部绕过后形成跨租户读取或消费；目录可见被误当作可编辑、可导出、可组包。

**目标差距**：版本级、显式、可撤销、可到期共享授权；默认拒绝，不可传递再共享；action 粒度分离 read／export／consume，不隐式授予 write／freeze／share。

**分类**：跨域契约＋工程实施＋Human 决策。共享粒度、撤权生效和敏感原文策略需 Human 批准。

### GAP-P0-03 AssetVersion 不可变只靠服务约定

**现状证据**：Draft revision 和冻结行锁已存在，Migration 未看到内容 UPDATE／DELETE 触发器，评估状态仍原地更新。

**风险**：未来代码、运维 SQL 或异常路径可改变已冻结内容或删除历史，contentDigest 与 RolePackage 复现失去可信基础。

**目标差距**：

1. 冻结内容列与状态／评估投影分离。
2. 数据库触发器拒绝冻结内容 UPDATE 和所有 AssetVersion 内容 DELETE；已被引用版本禁止物理删除。
3. 冻结按规范化输入 digest 幂等；审计记录状态变化而非篡改内容。
4. Migration 先识别并处理历史异常，再启用约束，不以“清洗”为名改写已引用历史。

**分类**：工程实施；异常历史处置和保留政策为 Human 决策。

### GAP-P0-04 敏感原文、秘密与导出边界不完整

**现状证据**：冻结仅有有限秘密模式扫描；Knowledge 文档／快照原文 GET 无对象权限；审计未形成资产导出事件。

**风险**：秘密进入不可变版本后难以撤回；有目录权限的主体可能读取或导出敏感原文；扫描误报／漏报没有处置流程。

**目标差距**：secretRef 替代秘密原文，敏感字段分级，readMetadata 与 readContent／export 分权，发现秘密时阻断冻结并生成安全审计；撤权后下一请求即拒绝。

**分类**：工程实施＋EAAGP-003 契约＋Human 决策。

## 3. P1：专业治理能力闭环

### GAP-P1-01 统一类型、状态与幂等契约不稳定

**风险**：`Schema`／`schema`、`sourceModel`／`sourcemodel` 等分叉会使校验绕过；Definition 与 Version 生命周期混合；全局幂等 key 可返回错误响应或无法识别载荷冲突。

**目标差距**：canonical kind enum、写入时规范化、版本状态机、按 actor／tenant／method／route／key 的幂等作用域和 requestHash；同键同载荷返回首结果，不同载荷 409。

**分类**：工程实施；是 S2 及后续写接口的公共前置。

### GAP-P1-02 版本废弃、固定引用和消费者准入不完整

**风险**：只有 Definition deprecated，无法精准停止某版本新用；数据库不阻止删除已引用版本；组包信任不足。

**目标差距**：版本级 deprecate、原因与替代版本、历史引用保留、新生产引用拒绝；EAAGP-002 消费时重新验证精确版本、digest、评估和授权。

**分类**：工程实施＋EAAGP-002 契约；deprecated 是否影响已部署实例由 Human 决策，本包默认只阻止新生产引用。

### GAP-P1-03 Tool／Connector 来源、发现与重评未闭合

**风险**：连接秘密、数据范围和健康状态无法治理；自动发现若直接覆盖资产会破坏审计；Schema／风险变化后旧评估可能仍被误用。

**目标差距**：Connector 详情与 secretRef、发现快照、人工采纳差异、健康分层；不兼容 Schema 或风险提升使评估失效并触发重评；真实运行绑定需 E2 验证。

**分类**：工程实施；外部 Connector 能力和真实 DSH 接口需对应任务确认，Human 决定高风险 Tool 的审批门槛。

### GAP-P1-04 Schema 专业治理核心缺失

**风险**：简化 JSON Schema 和通用 flatten diff 不能回答“对当前消费者是否兼容”；import 和字段本体绑定不可审计。

**目标差距**：版本化 validator、结构化 path diff、使用方向与 backward／forward／full 矩阵、精确 import 闭包与循环路径、验证证据、exact termVersionId＋sourcePath 绑定。

**分类**：工程实施；验证器语义与初版支持范围由 Architect 批准。

### GAP-P1-05 本体生命周期与破坏影响核心缺失

**风险**：Studio 对象模型不足以保证稳定 URI、术语替代、关系约束和映射评审；自动候选可能成为未评审生产硬依赖。

**目标差距**：ontology_details／terms／relations／mappings 一等模型，deprecated＋replacedBy，import 精确版本与循环路径，domain／range／基数影响；候选只可作为建议或弱关系，评审物化后才能生产引用。

**分类**：工程实施；URI 所有权和跨域本体共享由 Architect／Human 决策。

### GAP-P1-06 Variant 父版本、rebase 与物化幂等不完整

**风险**：可跨 asset 或对不允许类型派生；顶层浅合并造成语义歧义；并发覆盖和重复物化产生不可预期版本。

**目标差距**：same-asset 数据库和服务双重约束、允许 kind／字段白名单、revision 前置条件、显式 rebase、结构化冲突、canonical overlay 和 mergeRules；物化键包含 parentDigest、variantRevision、overlay、mergeRules、materializerVersion、tenant，同输入返回同版本。

**分类**：工程实施；允许派生的业务规则类型清单由 Architect 批准。

### GAP-P1-07 依赖关系与影响分析缺少授权证据语义

**风险**：图反查泄露无权对象；通用循环规则不适合所有关系；全量扫描和静默截断会把“不完整”误读为“无影响”；分析不可复验。

**目标差距**：hard／weak／derived 策略，先授权再遍历，持久化只读分析快照，dependencySnapshotDigest、兼容证据、建议动作、direct／indirect／runtime、snapshotAt、partial／truncated；分析不自动升级或修改资产。

**分类**：工程实施＋EAAGP-003 契约；自动建议是否允许触发工单而非升级为后续 Human 决策。

### GAP-P1-08 TaskRun 候选资产未进入统一发布链

**风险**：旧 `/flywheel/promote` 直接写旧 skill，不具备候选治理；敏感运行数据或不可复现内容可能绕过资产门禁。

**目标差距**：独立 Candidate、来源 digest、脱敏、通用化、评审、回归证据和状态机；全部通过后只创建普通 AssetDraft，仍走冻结、评估和发布，无一键生产发布。

**分类**：工程实施；TaskRun 查询／保留接口与运行域对齐，脱敏规则及证据门槛需 Human 批准。

### GAP-P1-09 Studio 当前投影代替不了历史证据

**风险**：Modeling candidate PUT 无 revision 条件，可能丢失更新；UPSERT 覆盖评审当前决定，无法还原谁在何时基于什么证据作决定。

**目标差距**：所有评审写操作带 revision；当前状态投影与追加式评审事件分离；决策关联输入 digest、证据版本和 actor。

**分类**：工程实施，可随本体和候选切片完成，不另建横向大改造。

## 4. P2：目录、体验与规模化

### GAP-P2-01 目录查询与详情工作区不完整

**目标差距**：服务端类型／名称／标签／owner／状态筛选、稳定排序与游标；完整版本、引用、评估、权限和审计页签；创建时保留 tags／source／license。

**分类**：工程实施，随 S1 完成最小闭环，专业页签随对应切片增量加入。

### GAP-P2-02 七类 UI 状态与可访问性不统一

**目标差距**：加载、空、失败、无权限、部分降级、异步进度和 requestId 统一；键盘可操作，焦点与错误摘要清晰；长图提供列表降级。

**分类**：工程实施；每片验收，不留到最后一次性“美化”。

### GAP-P2-03 大图、长 import 和异步任务缺少预算与降级

**目标差距**：深度、节点、边、耗时和响应大小预算；显式 partial／truncated；异步 analysisId 轮询与取消语义；指标、日志和审计不泄露敏感内容。

**分类**：工程实施；具体性能数字为建议目标，待容量评审和 E1／E2 压测。

### GAP-P2-04 文档与演示证据需随切片更新

**目标差距**：每片同步 API／Migration／权限／UI／回滚文档和可重复 Demo；测试脚本的结果必须标环境、证据等级、日期和未覆盖项，不把固定夹具写成真实外部系统通过。

**分类**：工程实施与集成治理。

## 5. 依赖关系与推荐关闭顺序

```text
EAAGP-003 PDP/PEP 契约（跨域前置）
                  │
                  ▼
S1 身份、授权、审计、目录 ───────────────┐
                  │                      │
                  ▼                      │
S2 不可变版本、生命周期、幂等             │
                  │                      │
       ┌──────────┼──────────┐           │
       ▼          ▼          ▼           │
S3 Tool/      S4 Schema   S5 Ontology     │
Connector          │          │           │
       │           └────┬─────┘           │
       │                ▼                 │
       │           S6 Variant             │
       │                │                 │
       └───────────────►▼                 │
                    S7 依赖与影响分析 ◄────┘
                           │
                           ▼
                    S8 候选资产与 Studio 加固

EAAGP-002 在 S2 后消费稳定版本契约，在 S1/S7 后接入授权图与影响证据。
```

依赖不是要求所有开发绝对串行，而是共享文件和契约必须串行集成。每个切片都应形成可演示、可回滚的业务闭环，避免“一人全数据库、一人全前端、一人全测试”的横向分工。

## 6. EAAGP-002／003 对接清单

| 对接方 | EAAGP-001 提供 | 需要对端提供／确认 | 未对齐前的处理 |
| --- | --- | --- | --- |
| EAAGP-002 | 精确 versionId、contentDigest、kind、tenant、status、依赖闭包／digest、评估证据、deprecated 规则 | RolePackage／Artifact／Release／Assignment 引用标识和消费回查接口；组包时再次 PEP | proposed 契约，不宣称可联调通过 |
| EAAGP-003 | asset action、资源属性、审计字段和所有 PEP 调用点 | PDP／PEP adapter、decisionId、policyVersion、撤权语义、共享授权判定 | 不以独立 `/authz/check` 冒充已接入 |
| 运行／TaskRun 域 | Candidate 来源引用和发布链接口 | TaskRun 读取、摘要、保留、撤权和真实运行证据 | 保留开放问题，不伪造 TaskRun |
| DSH／节点 | 不可变 runtimeBinding 与评估要求 | 真实消费、错误与健康证据 | E2 NOT RUN，固定夹具不能替代 |

正式契约内容见[ADR 与跨域契约草案](adr-contract-drafts.md)，全部保持 proposed。

## 7. Human／Manager 待决策清单

1. **共享授权**：是否批准版本级共享作为唯一跨租户方式；read／consume／export 的默认组合、最长有效期、撤权即时生效和禁止再共享。
2. **废弃语义**：版本 deprecated 是否只阻止新生产引用；已部署 RolePackage／Assignment 是继续、告警还是强制迁移。
3. **敏感内容**：秘密扫描命中后的隔离与解除流程；敏感原文和导出所需独立权限；已入不可变版本的秘密如何作废而不删除审计。
4. **历史保留**：已引用版本、依赖快照、评审和影响分析的保留期限；任何清理是否只能针对未引用 Draft。
5. **高风险 Tool**：风险提升、真实外部写入和高风险运行绑定的审批门槛。
6. **候选资产**：脱敏规则、回归集最小门槛、人工评审角色和来源撤权后的候选处理。
7. **本体与 Variant**：稳定 URI 所有权、跨域 import 政策、允许 Variant 的 kind 与 overlay 字段。
8. **性能与容量**：目录、兼容分析、图遍历和异步任务的建议目标是否采纳为正式 NFR。

## 8. 非差距／不应过度设计的部分

- 现有模块化单体、资产基础表、Draft revision、编译摘要和 Studio 工作区可复用，不需要重建独立资产微服务。
- 固定夹具仍有价值，应保留为确定性回归证据；问题在于证据等级表述，而非要求全部替换为真实系统。
- 影响分析应保持只读，初版不引入自动升级、自动 rebase 或自动发布。
- 自动发现与 Modeling 候选应保留“建议—评审—物化”模式，不追求无人值守直接生产发布。

## 9. 完成判据

差距不能因文档写完而关闭。每项至少需要：

1. 对应 ADR／跨域契约正式批准；
2. 实施切片完成并落入唯一任务边界；
3. 验收计划中相应正常、异常、越权、并发、Migration、浏览器或 E2 用例实际执行；
4. QA 记录证据等级、环境和未覆盖项；
5. 涉及 Human 政策的项目获得明确决定。

当前状态仅为“差距已识别、方案待评审”，不是差距已修复。
