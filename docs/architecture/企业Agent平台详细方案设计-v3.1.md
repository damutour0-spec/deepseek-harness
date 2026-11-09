# 企业 Agent 平台详细方案设计（v3.1）

> 文档状态：技术评审稿  
> 编制日期：2026-10-27  
> 架构基线：《企业 Agent 控制面架构蓝图（v3.1）》  
> 设计范围：企业控制面、中心 PackageCompiler、Node Agent、Runtime ExecutionAdapter，以及与 DSH、企业知识设施和业务系统的集成。  
> 本文只定义方案，不代表 DSH 已具备全部能力；DSH 实际能力必须通过阶段 0 的契约测试确认。
>
> 文档分工：本文维护技术总设计；按业务域拆分的 Requirement ID 和验收追踪见 `docs/requirements/README.md`，具体开发以经审批的 Task Order 为准。需求或验收变化不得只改代码而不回写对应文档。

---

## 0. 设计摘要

### 0.1 建设目标

以开源 DSH 为第一阶段执行底座，建设可定制、可本地部署的企业 Agent 资产与治理平台，形成以下闭环：

```text
企业资产创建/接入
→ 不可变版本与受控 Variant 派生
→ RoleDefinition 岗位定义
→ RolePackage 固定依赖
→ PackageCompiler 中心构建 BuildArtifact
→ 离线评估、审批与签名
→ PackageRelease 灰度发布
→ Node Agent 原子激活
→ DSH 固定版本执行
→ NormalizedRunEvent 证据回收
→ L0–L3 评估与资产改进
```

平台的核心交付不是一组资产管理页面，而是保证：**什么资产、由谁审批、以哪个构建产物、在哪个实例、为哪个用户、在什么权限和上下文下、执行了什么动作、产生了什么结果，均可追溯。**

### 0.2 第一阶段范围

| 纳入范围 | 不纳入范围 |
|---|---|
| DSH Runtime 及一种中心编译器、一种节点执行适配器 | 多 Runtime 通用适配框架与多 Runtime 认证 |
| MCP、Skill、Prompt、业务规则、知识引用、稳定上下文等资产 | 通用 Agent Builder、自研 Agent Loop |
| RolePackage、BuildArtifact、PackageRelease 全链路 | 在节点各自完成不可复现的构建 |
| 已有知识设施的源、快照、ACL、引用和评估治理 | 默认重建完整文档加工、向量库、图谱和搜索平台 |
| 节点注册、双状态收敛、任务控制、断网补传 | 控制面同步参与每个 Agent Step |
| RBAC/ABAC、PDP/PEP、审批、离线租约、审计 | 把 DSH 沙箱当作完整企业安全边界 |
| L0–L2 完整闭环和首个试点的 L3 指标 | 未经验证的通用质量阈值与全自动生产优化 |

### 0.3 设计原则

1. **Runtime 复用**：DSH 负责执行，控制面负责资产、治理和证据。
2. **Runtime 中立建模**：企业领域对象不暴露 DSH 表结构和内部配置模型。
3. **不可变事实**：AssetVersion、RolePackage、BuildArtifact 和已审批内容不可原地改写。
4. **中心确定性构建**：发布前生成真实 Runtime 产物，节点只校验、部署和激活。
5. **最终产物门禁**：评估、审批、灰度和 TaskRun 绑定同一 `contentDigest`。
6. **显式派生**：Variant 固定父版本，rebase 必须人工触发并重新验证。
7. **声明式收敛**：中心维护 DesiredState，节点上报 ObservedState，持续协调差异。
8. **默认拒绝**：身份、资源、动作、环境、数据范围和运行上下文共同参与授权。
9. **离线有界**：离线执行依赖有效期、配额和签名租约，高风险动作失败关闭。
10. **证据先于评分**：业务结果、工具执行、权限判断与模型输出分别记录并关联。

### 0.4 术语与命名

| 名称 | 定义 |
|---|---|
| Asset | 企业能力的逻辑身份，不保存某一版具体内容 |
| AssetDraft | 可编辑的资产草稿，不是可部署版本 |
| AssetVersion | 已冻结的不可变资产内容及其依赖、来源和摘要 |
| Variant | 固定父版本的可维护派生定义，不可直接部署 |
| RoleDefinition | 可编辑岗位定义，描述职责、输入输出、编排和验收要求 |
| RolePackage | 固定全部资产版本、策略和评测要求的 Runtime 中立组合 |
| BuildArtifact | 面向指定 Runtime 版本和编译器版本生成的不可变产物 |
| PackageRelease | 对特定 BuildArtifact 的审批、目标范围、灰度和发布记录 |
| Node | 安装 Node Agent 的服务器、工厂主机或边缘环境 |
| RuntimeInstance | 节点上的 DSH 进程或部署单元，是配置激活单位 |
| RuntimeAssignment | 某实例上某岗位的目标 PackageRelease 与运行配额 |
| Task | 需要完成的业务目标，可人工、事件或定时创建 |
| TaskRun | Task 的一次实际执行，重试产生新的 TaskRun |
| NormalizedRunEvent | 用于治理和评估的统一事件，保留原始事件类型 |
| PDP / PEP | 策略决策点 / 策略执行点 |

旧版 `EmployeeRelease` 不再使用；其职责按性质拆入 `RolePackage`、`BuildArtifact` 和 `PackageRelease`。

---

## 1. 用户、场景与产品边界

### 1.1 角色与职责

| 用户角色 | 主要职责 | 默认禁止事项 |
|---|---|---|
| 平台管理员 | 租户、节点、系统配置、兼容矩阵和运维 | 不得默认查看敏感业务原文 |
| 资产管理员 | 资产接入、版本、来源、依赖和生命周期 | 不得自行批准高风险生产发布 |
| 领域专家 | Skill、规则、知识、上下文和评测集维护 | 不得绕过权限引用知识或工具 |
| 岗位负责人 | RoleDefinition、RolePackage 和岗位验收 | 不得修改已冻结岗位包 |
| 发布审批人 | 评估复核、风险审批、灰度与扩大发布 | 不得审批自己未获授权的租户或范围 |
| 节点运维员 | 节点注册、状态、诊断和受控运维 | 不得执行任意 shell 或修改产物 |
| 业务用户 | 创建任务、查看授权结果、人工复核 | 不得选择未授权岗位、版本和数据范围 |
| 审计员 | 只读审计、证据关联和受控导出 | 不得改变业务或发布状态 |
| 评估人员 | 评测集、评估执行、失败分析和门禁建议 | 不得用人工评分替代程序安全校验 |

同一用户可拥有多个角色；高风险职责应支持职责分离。资产创建人、发布审批人和生产执行审批人是否必须不同，由租户策略配置。

### 1.2 核心业务场景

1. 将现有 MCP 工具注册为可治理资产，发现 Schema 变化并评估影响。
2. 从通用 Skill 派生工厂 Variant，在不复制完整内容的情况下维护差异。
3. 组合 Skill、MCP、知识快照、稳定上下文和策略形成质量异常分析岗位。
4. 中心构建 DSH 专用产物，对最终产物执行回归、安全和兼容性评估。
5. 审批后先发布到模拟节点，再灰度到生产节点，失败时保留或恢复旧版本。
6. 业务用户在授权范围内创建任务，DSH 使用固定版本执行并生成证据。
7. 中心离线时，节点按本地有效策略继续低风险任务，高风险新动作被拒绝。
8. 将失败任务转为评测用例，修改资产后重新构建、评估和发布。

### 1.3 首个试点

首个试点采用**只读型质量异常分析岗位**：

```text
读取已授权 QMS/MES 数据
→ 检索质量 SOP、工艺文件和历史案例
→ 注入企业、质量和岗位上下文
→ 生成带引用的异常分析报告
→ 人工复核与业务评价
→ 失败样本进入回归集
```

试点不包含设备控制、工艺参数自动写回和无人值守生产写入。

---

## 2. 总体技术设计

### 2.1 逻辑组件

| 组件 | 核心职责 | 主要存储/依赖 |
|---|---|---|
| Identity & Access Service | 租户、用户、组织、RBAC/ABAC、PDP | PostgreSQL、企业身份源 |
| Asset Service | Asset、Draft、Version、Variant、依赖和引用 | PostgreSQL、对象存储 |
| Knowledge & Context Service | 知识源映射、快照、ContextProvider、组合预览 | 现有知识设施、PostgreSQL |
| Role Service | RoleDefinition、RolePackage、依赖解析 | PostgreSQL |
| Build Service | DSH PackageCompiler、构建任务、签名材料 | 构建工作器、对象存储 |
| Evaluation Service | 评测集、离线/在线评估、门禁和基线 | PostgreSQL、对象存储 |
| Release Service | 审批、签名、灰度、回滚、发布收敛 | PostgreSQL、NATS |
| Fleet Service | Node、RuntimeInstance、Assignment、双状态 | PostgreSQL、NATS |
| Task Control Service | Task、TaskRun、调度和控制命令 | PostgreSQL、NATS |
| Evidence Service | 统一事件、工具台账、用量、审计索引 | NATS、PostgreSQL、对象存储 |
| Node Agent | 节点身份、下载验签、命令白名单、缓存和补传 | 本地磁盘、mTLS 通道 |
| ExecutionAdapter | DSH 部署、激活、任务控制、事件归一化 | DSH SDK/API、本地状态 |
| MCP Gateway / PEP | 工具准入、参数校验、凭据注入和结果核实 | 凭据系统、业务系统 |

第一阶段可采用模块化单体＋独立构建/评估工作器＋Node Agent，降低部署复杂度；逻辑边界不得因此消失。证据量、构建量或组织规模达到瓶颈后，再按上述边界拆服务。

### 2.2 部署视图

```mermaid
flowchart TB
    subgraph Center["企业中心 / 私有云"]
        UI["管理控制台"]
        API["API Gateway / 控制面模块"]
        BUILD["构建与评估工作器"]
        DB[("PostgreSQL")]
        OBJ[("对象存储")]
        BUS["NATS JetStream"]
        IDP["企业身份与凭据系统"]
        UI --> API
        API --> DB
        API --> OBJ
        API --> BUS
        BUILD --> OBJ
        BUILD --> DB
        API --> IDP
    end

    subgraph Site["工厂 / 边缘站点"]
        NA["Node Agent"]
        EA["DSH ExecutionAdapter"]
        DSH["DSH Runtime"]
        PEP["MCP Gateway / 本地 PEP"]
        NA --> EA --> DSH
        DSH --> PEP
    end

    KB["现有知识设施"]
    BIZ["MES / QMS / ERP / 数仓"]
    NA <-- "主动出站 mTLS / NATS over TLS / HTTPS" --> BUS
    NA <-- "受控 HTTPS" --> API
    DSH --> KB
    PEP --> BIZ
```

### 2.3 控制面与执行面边界

| 能力 | 控制面 | Node Agent / Adapter | DSH |
|---|---|---|---|
| 企业资产和岗位 | 权威管理 | 只读缓存 | 使用编译结果 |
| Runtime 构建 | 中心执行并留档 | 校验产物，不重新编译 | 加载产物 |
| 配置目标 | DesiredState | 执行协调并上报 | 当前实际配置 |
| Agent Loop / 会话 | 不实现 | 调用受支持控制接口 | 权威执行 |
| Checkpoint | 保存引用和元数据 | 按需读取/恢复 | 权威保存 |
| 工具权限 | 策略与审批决策 | 本地租约和命令约束 | PEP 与 Gateway 执行 |
| 运行证据 | 聚合、索引、评估 | 持久化队列和补传 | 产生原生事件 |
| 业务补偿 | 记录补偿要求与结果 | 不擅自重放 | 按受控工具流程执行 |

### 2.4 技术选型约束

- PostgreSQL 保存权威元数据、状态、策略、评估和审计索引。
- 对象存储保存资产大文件、BuildArtifact、构建日志、原始证据和导出文件。
- NATS JetStream 用于发布通知、节点事件、台账和用量；不能替代 PostgreSQL 权威状态。
- 节点本地持久化最后有效产物、授权租约、事件队列和必要缓存。
- 所有外部接口均有 `schemaVersion`；消费者按 `eventId` 幂等。
- 不直接依赖 DSH 数据库，不使用未审查的内部接口实现生产能力。

---

## 3. 功能模块详细设计

### 3.1 资产中心

#### 3.1.1 统一资产目录

**功能要求**

- `AST-01`：按租户、类型、名称、标签、owner、状态和来源检索。
- `AST-02`：展示资产版本、Variant、依赖、被引用岗位、构建产物和部署范围。
- `AST-03`：支持草稿编辑、冻结版本、版本对比、废弃和影响分析。
- `AST-04`：记录开源许可、外部来源、数据加工和生成过程。
- `AST-05`：已冻结或被引用版本不可物理删除，只能废弃或限制新引用。
- `AST-06`：生产引用必须解析为精确 `versionId`，禁止未解析的 `latest/stable`。

**编辑与冻结规则**

1. AssetDraft 是可变工作对象，使用 `revision` 做乐观锁。
2. 冻结时执行 Schema、敏感信息、依赖和来源校验，生成 AssetVersion。
3. AssetVersion 内容地址和 `contentDigest` 在创建后不可变化。
4. 修改已冻结内容必须回到新 Draft，再生成新 AssetVersion。
5. `deprecated` 只禁止新引用，不破坏历史构建和 TaskRun 追溯。

#### 3.1.2 MCP Connector 与 Tool

- Connector 保存系统、环境、endpoint、协议、owner、secretRef 和数据分类，不保存明文凭据。
- 健康检查依次执行网络连接、MCP initialize、list tools、Schema 校验和可选只读探针。
- ToolVersion 保存出入参 Schema、读写属性、风险、数据范围、审批要求和补偿能力。
- 自动发现只生成差异建议，不得直接覆盖已发布 ToolVersion。
- 工具删除、风险提升、Schema 不兼容变化时，受影响 RolePackage 必须重新评估。
- 节点只获得授权 Tool 白名单和连接引用，凭据由 Gateway 或受控凭据组件注入。

**Connector 状态**：`unknown / checking / up / degraded / down / disabled`。进程存活或网络连通不能单独判为 `up`。

#### 3.1.3 Skill、Prompt 与业务规则

- 保存用途、适用条件、正文、输入输出、依赖、示例、owner 和评测要求。
- 冻结前执行 DSH loader 兼容校验、敏感信息扫描和依赖检查。
- 支持从运行产物创建候选资产，但必须记录 `sourceTaskRunId`、来源证据和评审记录。
- 候选资产必须脱敏、通用化并通过回归评估，不允许一键直接发布生产。
- Prompt、规则与 Skill 的覆盖字段采用白名单，禁止通过 Variant 改写安全策略。

#### 3.1.4 Schema 资产

Schema 是一等企业资产，用于统一描述工具输入输出、任务结果、事件、业务对象和 ContextProvider 数据结构，不再只作为 Tool 或 Prompt 内的一段附属文本。

**管理内容**

- 逻辑身份：`schema.<domain>.<name>`，owner、租户、分类、标签和来源。
- 版本内容：格式、dialect、正文、命名空间、兼容性策略、示例和校验器版本。
- 使用绑定：作为 Tool 输入/输出、Task 输入/输出、事件、知识元数据或上下文结构的引用。
- 语义绑定：Schema 字段可引用 OntologyTerm，明确字段对应的业务实体、属性和单位。
- 差异与兼容：字段新增/删除、类型变化、必填变化、枚举变化和约束变化的结构化 diff。

**规则**

1. 第一阶段优先支持 JSON Schema 和 OpenAPI 内嵌 Schema；其他格式通过 Validator 扩展，不在 UI 中伪装为已支持。
2. Schema 正文保存在 AssetVersion，引用方固定 `schemaVersionId`；路径级绑定另存 `sourcePath`，如 `$.input.workOrderId`。
3. 兼容性不能只依据 SemVer，必须按格式执行 backward、forward 或 full 校验，并保存校验器版本和结果。
4. 可选字段新增、必填字段新增、类型收窄和枚举删除具有不同影响，兼容结论由使用方向决定。
5. 已被 Tool、RolePackage 或事件消费的 Schema 不允许物理删除；废弃前必须完成影响分析。
6. Schema 可 import 其他 Schema，也可绑定本体术语；冻结时必须检测依赖闭合和循环。
7. 示例数据必须脱敏，校验通过不代表业务语义正确，仍需本体绑定和任务评估。

**冻结校验**

```text
格式解析 → dialect/引用校验 → import 闭包 → 循环检测
→ 示例校验 → 与上一版本兼容性检查 → 本体字段绑定检查
→ 下游影响分析 → AssetVersion + contentDigest
```

#### 3.1.5 本体资产

本体用于统一企业实体、关系、术语、单位和约束，为 Schema、知识、上下文、Skill 和工具提供共同语义，不与知识文档或实时业务数据混为一谈。

**管理内容**

- Ontology：命名空间、领域、owner、版本、格式和来源。
- OntologyTerm：稳定 URI、类型、标签、定义、同义词、单位、状态和 owner。
- OntologyRelation：主体、谓词、客体、domain/range、基数和约束。
- OntologyMapping：本体术语与外部 Schema 字段、数仓列、业务实体或其他本体术语的映射。
- OntologyImport：对上游本体版本的显式引用。

**规则**

1. 第一阶段聚焦术语、实体、关系、约束和映射，不建设通用本体推理平台；现有 Neo4j 等系统继续作为图基础设施。
2. 术语 URI 保持稳定，改名通过标签和同义词管理；删除、domain/range 收窄、基数收紧和约束变化必须做破坏性影响分析。
3. 术语废弃采用 `deprecated + replacedBy`，不得因被替代而破坏历史 Schema、RolePackage 和 TaskRun 的解释。
4. OntologyMapping 分为人工确认、待评审和自动候选；自动候选不得直接成为生产硬依赖。
5. 推理或自动映射结果必须记录规则/模型版本和来源，不能覆盖人工确认结果。
6. 本体 import 固定版本并检测循环；跨领域共享必须显式授权。
7. 本体变化只产生影响提示，不自动升级下游；下游必须生成新版本、重新评估和发布。

#### 3.1.6 Variant 派生

**允许范围**：第一阶段仅用于 Skill、Prompt、业务规则和稳定上下文。

**派生规则**

- 使用 JSON Patch 或受限字段覆盖，不实现通用任意对象继承。
- `parentVersionId` 固定；父资产发布新版本不会改变既有 Variant。
- `overlay` 只能修改该资产类型允许的字段。
- 权限、审批、安全策略和 MCP Tool Schema 不允许多层隐式覆盖。
- 多来源冲突必须返回结构化冲突列表并阻止物化，不能静默后写覆盖先写。
- Variant 本身不可部署；物化结果必须生成新的 AssetVersion，并记录 `sourceVariantId` 和 `sourceVariantRevision`。
- rebase 生成 Variant 新 revision，展示父版本差异和 overlay 冲突；必须重新物化、构建、评估和审批。

**物化输入输出**

```text
输入：parentVersionId + variantRevision + overlay + mergeRules + materializerVersion
处理：读取不可变父版本 → 校验覆盖白名单 → 应用受限合并 → 完整 Schema 校验
输出：新 AssetVersion + materializationReport + contentDigest
```

#### 3.1.7 统一资产依赖与影响分析

资产依赖以 **AssetVersion 为有向图节点**，边表示一个版本对另一个版本的明确引用。Asset 逻辑身份只用于聚合展示，生产依赖不能用“最新版本”形成不确定边。

**依赖分类**

| 类别 | relationType | 示例 | 发布约束 |
|---|---|---|---|
| 结构依赖 | `schemaInput / schemaOutput / imports` | Tool 输入 Schema、Schema 引用 Schema | 硬依赖，必须闭合 |
| 语义依赖 | `semanticBinding / ontologyImport` | Schema 字段绑定实体、本体 import | 生产硬依赖必须固定并评审 |
| 能力依赖 | `usesTool / usesSkill / usesPrompt` | Skill 使用 Tool、岗位使用 Skill | 硬依赖，校验权限与兼容性 |
| 知识依赖 | `usesKnowledge` | Skill 或岗位引用知识快照 | 硬依赖，校验 ACL 和快照 |
| 上下文依赖 | `usesContext` | 岗位使用稳定上下文 | 硬依赖，校验冲突和预算 |
| 策略依赖 | `usesPolicy` | 岗位引用访问或审批策略 | 硬依赖，不允许 Variant 隐式覆盖 |
| 派生关系 | `derivedFrom` | Variant 的父版本、物化来源 | 独立记录，不与普通 uses 混淆 |
| 弱语义关联 | `relatedTo / mappingCandidate` | 推荐术语、自动映射候选 | 默认不阻断，不得成为生产隐式输入 |

**主要资产依赖矩阵**

| 资产 | 可引用的依赖资产 | 关键校验 |
|---|---|---|
| Schema | Schema、OntologyTerm | import 闭合、兼容性、字段语义绑定 |
| Ontology | Ontology、外部语义源 | import 循环、URI、domain/range、映射评审 |
| MCP Tool | Schema、OntologyTerm | 输入输出结构、实体语义、风险和数据范围 |
| Skill | Tool、Skill、Prompt、Schema、Knowledge、Ontology | 工具权限、循环调用、输出结构、知识 ACL |
| Prompt / 业务规则 | Schema、Ontology、Knowledge | 输出契约、术语有效性、规则冲突 |
| Knowledge | Schema、Ontology | 元数据结构、语义索引、快照和权限 |
| 稳定上下文 | Schema、Ontology、Knowledge、业务规则 | 组合冲突、术语版本、注入预算 |
| RoleDefinition / RolePackage | 上述全部生产资产 | 依赖闭包、精确版本、权限、评估和兼容矩阵 |

**依赖记录最小字段**

```text
dependencyId / tenantId / sourceVersionId / targetVersionId
relationType / sourcePath / targetUri / required
compatibilityPolicy / reviewStatus / createdBy / createdAt
dependencyDigest / provenance
```

**冻结与构建规则**

1. 草稿可保存未解析依赖，但冻结 AssetVersion 前必须解析为精确目标版本。
2. 所有 `required=true` 的依赖必须存在、可见、未废弃且通过类型和兼容性校验。
3. 对硬依赖执行 DFS 循环检测；发现循环时返回完整路径并阻止冻结，不能等到节点运行才发现。
4. 弱关联默认不参与运行时闭包；转为生产依赖时必须评审并改为明确强关系。
5. 跨租户引用必须来自显式共享资产并再次执行数据分类和权限检查。
6. RolePackage 保存依赖闭包快照和 `dependencyDigest`，构建时重新验证，不直接遍历可变的草稿图。
7. Variant 的 `parentVersionId` 和物化来源独立保存；派生变化不能静默改写下游依赖。
8. 依赖更新不自动升级下游，系统只生成影响清单和重新评估建议。

**变更影响分析**

从变更版本沿反向依赖边遍历，分别返回：

- 直接影响：直接引用该版本的 Tool、Skill、Schema、Ontology、上下文和岗位；
- 间接影响：受影响的 RolePackage、BuildArtifact、PackageRelease 和 RuntimeAssignment；
- 运行影响：当前灰度/生产实例范围，不默认遍历并暴露无权限历史任务；
- 兼容结论：兼容、需复核、破坏性或未知，并附校验规则与证据；
- 建议动作：无需动作、更新映射、重新冻结、重新构建、重新评估或阻止废弃。

影响分析是只读计算并保存 `analysisId`、输入版本、依赖快照和时间；执行升级必须另走新版本与发布流程。

### 3.2 知识与企业上下文

#### 3.2.1 知识治理

第一阶段以接入和治理现有知识设施为主：

- KnowledgeSource 映射现有知识库、搜索、图谱或文档系统。
- KnowledgeSnapshot 固定可复现的内容或索引快照、查询策略和权限版本。
- RolePackage 只引用已验证的快照，不在构建时复制整库。
- 检索必须同时应用知识 ACL 和用户/岗位 ABAC 数据范围。
- 检索结果保留文档、段落、位置、快照、查询策略和 `traceId`。
- 知识更新只触发影响分析，不静默改变已发布 RolePackage。
- 只有现有设施不能满足解析、分段或向量检索时，才补充 ingestion 和 pgvector。

**知识快照不可变边界**：快照可引用外部不可变索引代次；若外部系统无法保证历史快照可读取，则必须标记为不可回放，不能宣称完全可复现。

#### 3.2.2 上下文分类

| 类型 | 示例 | 权威来源 | 进入运行方式 |
|---|---|---|---|
| 稳定上下文 | 术语、指标、本体、岗位规则、合规要求 | 资产中心 | AssetVersion/Variant 随岗位包发布 |
| 工作上下文 | 项目、工单、空间、业务对象、历史结论 | 业务系统/团队空间 | 引用＋版本＋运行时权限读取 |
| 实时上下文 | 当前用户、当前工单、设备状态 | ContextProvider | TaskRun 启动或步骤需要时受控注入 |
| 运行上下文 | 会话、中间变量、临时记忆、Checkpoint | DSH | 本地管理，中心保存引用 |

#### 3.2.3 ContextProvider 契约

```text
describe() → providerId, schemaVersion, supportedScopes, freshness, authRequirements
resolve(request) → contextItems[], contextHash, observedAt, expiresAt, sourceRefs[]
checkAccess(subject, scope, resourceRefs) → allow/deny
```

`resolve(request)` 至少包含租户、用户、岗位、TaskRun、数据范围、所需 Section 和 Token 预算。Provider 不得返回明文秘密，不得绕过源系统权限。

#### 3.2.4 上下文组合与快照

组合顺序固定为：

```text
企业 → 领域 → 岗位 → 工作 → 实时/运行
```

低优先级可补充，不可覆盖安全、权限和合规规则。每次 TaskRun 保存：

- 稳定上下文 `assetVersionIds`；
- 工作上下文引用及版本；
- 实时上下文的 `contextHash`、来源、获取时间和过期时间；
- 实际注入 Section、裁剪原因、Token 用量和敏感内容引用；
- `contextSnapshotId`，而非默认保存全部敏感原文。

### 3.3 岗位与构建中心

#### 3.3.1 RoleDefinition

RoleDefinition 包含：

- 岗位说明、职责、禁止事项、输入输出 Schema、owner 和 KPI；
- 资产需求及允许版本约束，但草稿阶段可使用可解析约束；
- Agent 编排、并行、重试、人工 Checkpoint 和失败策略；
- 工具权限、数据范围、审批、沙箱和资源要求；
- 模型路由策略、知识查询策略、上下文组合和资源配额；
- 评测集、门禁、业务验收和灰度要求。

RoleDefinition 使用 `revision` 乐观锁。生成 RolePackage 时解析全部依赖并冻结快照；后续编辑不会改变既有 RolePackage。

#### 3.3.2 RolePackage

RolePackage 是不可变、Runtime 中立的岗位组合，必须固定：

- 全部资产 `versionId`、知识 `snapshotId` 和策略版本；
- Runtime 类型及已验证兼容范围；
- 输入输出、编排、模型路由和资源策略；
- 评测集、门禁和验收要求；
- 完整依赖闭包、来源和 `packageDigest`。

禁止引用不存在、已废弃、越权、依赖不闭合或 Schema 不兼容的资产。若业务确需引用 deprecated 资产进行历史重建，应使用独立管理接口并留下审计，不能用于新生产发布。

#### 3.3.3 PackageCompiler

中心编译器接口：

```text
getCapabilities(runtimeVersion) → CapabilityDeclaration
validatePackage(rolePackage, runtimeVersion) → ValidationReport
normalizeAssetReferences(rolePackage) → NormalizedPackage
buildArtifact(normalizedPackage, compilerVersion, runtimeVersion) → BuildResult
```

**构建步骤**

1. 校验 RolePackage 摘要、Schema、来源和依赖闭包。
2. 检查 Runtime 版本、编译器版本和能力兼容矩阵。
3. 规范化引用、字段顺序、路径和编码，生成规范化输入。
4. 映射为 DSH Profile、Bundle、配置补丁和 Provider 配置。
5. 执行静态安全扫描，确认不含明文秘密和未批准外发配置。
6. 生成依赖清单、构建日志、产物文件和确定性摘要。
7. 将产物写对象存储，数据库记录 BuildArtifact。
8. 可重复构建同一输入，比较规范化产物摘要；不一致时输出差异原因。

`contentDigest` 的输入必须包含规范化 Manifest 和全部产物内容；时间戳、随机构建目录等非确定性信息不得进入摘要，确需保留的非确定性内容必须单独记录。

### 3.4 评估、审批与发布中心

#### 3.4.1 离线评估

离线评估只针对已经生成的 BuildArtifact：

- 验证产物可加载、Schema 正确、依赖可用和 Runtime 能力匹配。
- 使用固定评测集和基线 BuildArtifact 比较质量、成本、时延和稳定性。
- 安全场景必须包含越权、提示注入、敏感信息、工具参数篡改和未批准外发。
- 程序校验、业务系统比对和人工复核优先于 LLM-as-judge。
- EvaluationRun 绑定 `artifactId + contentDigest + datasetVersion + gateVersion + runtimeVersion`。
- 任一绑定项变化，原评估不适用于新发布。

#### 3.4.2 审批与签名

审批载荷至少包含：

```text
tenantId / rolePackageVersionId / artifactId / contentDigest
evaluationRunId / gateDecisionId / approvedScope / riskSummary
approvalPolicyVersion / payloadHash
```

- 审批人查看的摘要必须由同一 `payloadHash` 生成。
- 批准后生成不可变 ApprovalDecision 和发布签名。
- 修改产物、评估、审批范围或策略后，旧审批自动失效。
- 目标实例只能在 `approvedScope` 内调整；扩大范围需要新审批。
- 支持双人审批、有效期和职责分离；拒绝与过期也保留完整记录。

#### 3.4.3 灰度、在线评估与回滚

- 灰度维度：节点、工厂、岗位、实例标签和比例。
- 每批发布记录目标、成功、失败、漂移、在线指标和继续条件。
- 自动暂停/回滚阈值来自岗位 GateVersion，不使用平台统一猜测值。
- 回滚是激活另一个已审批且仍兼容的 BuildArtifact，不是删除失败产物。
- 新任务使用当前激活 PackageRelease；运行中 TaskRun 保持原版本。
- 配置回滚不撤销 MES/ERP/QMS 已发生的写入，业务补偿必须单独设计和审计。

#### 3.4.4 发布工作流与 PackageRelease 状态分离

蓝图中的端到端发布流程为：

```text
Draft → Validate → Build → OfflineEvaluate → Approve
→ Canary → OnlineEvaluate → Rollout → Active
```

其中 `Draft / Validate / Build / OfflineEvaluate` 是 ReleaseWorkflow 对 RolePackage、BuildArtifact 和 EvaluationRun 的流程编排状态，不要求 PackageRelease 在 Artifact 尚未存在时提前创建。只有最终 Artifact 构建且离线评估完成后，才创建 PackageRelease 并进入审批。

PackageRelease 使用以下持久状态：

```text
PENDING_APPROVAL → APPROVED → CANARY → ONLINE_EVALUATING → ROLLOUT → ACTIVE
PENDING_APPROVAL → REJECTED
CANARY / ONLINE_EVALUATING / ROLLOUT → PAUSED → 原状态
ACTIVE → SUPERSEDED
```

- ReleaseWorkflow 保存当前步骤、关联 RolePackage/Artifact/Evaluation、失败原因和重试次数。
- PackageRelease 创建时必须固定 Artifact、digest、EvaluationRun 和批准范围。
- PAUSED 记录 `pausedFromStatus`，恢复时回到原流程状态，不跳过在线门禁。
- Rollback 是切换 Assignment 的动作，不是 PackageRelease 状态。执行回滚时创建新的 rollback PackageRelease，引用已获批且仍兼容的历史 BuildArtifact，并记录 `rollbackOfReleaseId`；是否可复用原评估和采用紧急审批由 rollbackPolicy 决定。被回滚的当前 Release 标记 SUPERSEDED，历史事实保持不变。
- 状态变化使用 revision 条件更新，审批、灰度和回滚接口不得绕过状态机直接改库。

### 3.5 Fleet 与节点管理

#### 3.5.1 节点注册

1. 管理员创建一次性 enrollment token，绑定租户、站点和有效期。
2. Node Agent 生成节点密钥和 CSR，使用 token 发起注册。
3. 中心校验后签发节点证书，返回 nodeId 和初始策略。
4. 节点上报 Agent、Adapter、DSH、资源、网络和能力信息。
5. 中心建立 RuntimeInstance 和初始 DesiredState。
6. token 用后失效，后续只使用节点证书认证。

支持证书轮换、吊销和节点注销。节点只能更新自身状态，不得冒用其他节点或租户。

#### 3.5.2 RuntimeAssignment 与实例粒度

- 默认实例边界为租户×环境，可在实例内配置多个岗位 Assignment。
- 高风险写入、强合规、特殊 OT 驱动或资源隔离场景，采用一实例一岗位。
- 每个 Assignment 固定 `roleId + desiredPackageReleaseId + policyVersion + quota`。
- 调度不能只判断实例 ready，还要判断对应 Assignment ready。
- 实例可以整体 paused，也可只暂停某岗位接收新任务。

#### 3.5.3 DesiredState / ObservedState

**DesiredState**：Assignments、目标 Runtime 版本、策略版本、资源配额、是否接新任务和期望运维动作。

**ObservedState**：实际 BuildArtifact 和 digest、DSH/Adapter/插件版本、依赖就绪、能力、容量、最近错误、最近心跳和部署回执。

实例状态：

| 状态 | 进入条件 | 是否接新任务 |
|---|---|---|
| ready | 心跳正常、摘要一致、必要依赖就绪 | 是 |
| drift | Desired 与 Observed 不一致 | 按策略，默认否 |
| deploying | 正在下载、准备或激活 | 否 |
| degraded | 在线但非必要或部分必要能力异常 | 仅满足能力要求的任务 |
| stale | 心跳超过软超时 | 否 |
| offline | 超过离线判定或主动离线 | 否，本地已受理任务按租约执行 |
| paused | 管理动作禁止接新任务 | 否 |
| deregistered | 已注销 | 否 |

有心跳不等于 ready；中心状态来自条件更新和最近事实，不由前端直接修改。

### 3.6 任务与运行台账

#### 3.6.1 Task 与 TaskRun

- Task 保存业务目标、发起人、优先级、输入引用、数据范围和生命周期。
- TaskRun 固定 PackageRelease、BuildArtifact、Runtime、Assignment 和上下文快照。
- 重试创建新 TaskRun，不覆盖旧运行；必须明确沿用旧发布或选择新发布。
- 暂停、恢复、取消均为带 `commandId` 的异步命令，以节点回执更新实际状态。
- 页面显示的“已请求暂停”和“已暂停”必须区分。
- 归档只改变管理状态，不删除产物、台账、用量和审计。

**TaskRun 状态机**

```text
pending → dispatching → running ⇄ pause_requested → paused
running → completed / failed / cancelled
paused → resuming → running
running/paused → cancel_requested → cancelled
failed → （人工重试）新 TaskRun
completed/failed/cancelled → archived
```

非法流转返回 `409 TASK_RUN_INVALID_TRANSITION`，通过数据库条件更新防止并发双写。

#### 3.6.2 调度规则

调度器按顺序过滤：

1. 租户、环境、岗位和用户授权匹配；
2. PackageRelease 状态为 CANARY 或 ACTIVE，且任务符合灰度范围；
3. Node、RuntimeInstance、Assignment 状态允许接新任务；
4. Runtime 能力和版本满足 BuildArtifact 要求；
5. 数据 locality、网络、资源、配额和模型策略满足；
6. 选择可用实例并创建幂等 dispatch 命令。

无可用实例时返回可解释原因，不得静默降级到未批准 Runtime、模型或数据范围。

#### 3.6.3 运行台账

运行台账按 TaskRun 聚合：

- 发起人、授权、审批、岗位、发布、构建、实例和模型路由；
- 输入输出摘要、知识引用、上下文快照和工具调用；
- 每次工具调用的参数摘要、payloadHash、结果、业务凭证和耗时；
- 原始对话和敏感内容只保存受控引用或加密副本；
- 支持按 traceId 还原跨服务、跨节点时间线；
- 台账只追加，订正使用新事实记录，不修改历史事件。

### 3.7 评估与运营

| 层级 | 输入事实 | 典型指标 | 主要用途 |
|---|---|---|---|
| L0 运行可靠性 | 发布、任务、工具、恢复事件 | 完成率、超时率、恢复率、发布成功率 | 判断运行底座稳定性 |
| L1 任务质量 | 输出、黄金答案、引用、人工复核 | Schema、正确率、证据完整率、返工率 | 判断任务完成质量 |
| L2 治理与安全 | PDP/PEP、审批、敏感数据和外发事件 | 越权、审批绕过、策略拒绝、安全事件 | 发布一票否决与审计 |
| L3 业务价值 | 业务系统结果、人工工时、岗位 KPI | 周期、人工介入、错误率、单位成本 | 判断是否扩大业务应用 |

- 指标必须给出分子、分母、时间窗、过滤条件和数据来源。
- 成功率只统计已结束 TaskRun；取消是否计入失败由指标定义明确。
- 成本关联模型价格版本，历史成本不因价格表变化而重写。
- 手工补录单独标记并审计，不能成为默认权威用量来源。
- 线上失败可转为评测用例，但必须脱敏并保留来源 TaskRun。
- 自动优化只能产生新 Draft，不能未经评估和审批直接发布生产。

### 3.8 治理、审批与审计

#### 3.8.1 身份与授权

- 企业身份源负责用户、组织和在职状态；平台不默认另建密码体系。
- RBAC 决定功能与岗位角色，ABAC 决定工厂、产线、数据分类、环境和业务对象范围。
- 资产“可见”、岗位“可执行”、数据“可读取”和工具“可调用”是不同权限。
- 离职/调岗触发策略刷新、缓存失效和租约收紧；历史台账保持可追溯。
- 跨租户默认拒绝，平台管理员的跨租户运维也需要明确授权和审计。

#### 3.8.2 动作审批

动作审批绑定：

```text
taskRunId / action / resource / dataScope / payloadHash
policyVersion / requester / approver / expiresAt / nonce
```

批准只对同一参数、同一范围和同一 nonce 有效一次。参数变化、任务取消、审批过期或策略撤销后不得执行。审批通过不等于工具写成功，仍须业务结果核实。

#### 3.8.3 审计

审计覆盖登录、身份同步、授权、资产、Variant、构建、评估、发布、节点命令、任务、工具、审批、导出和系统配置。

- 审计事件只追加，包含 actor、requestId、traceId、tenantId、前后值摘要和时间。
- 敏感字段按版本化脱敏规则处理，查看原文需要额外权限。
- 支持完整性校验、在线与归档留存、游标增量导出和 SOC 集成。
- 合规目标需要按企业适用法规单独验证，不能仅凭审计功能宣称自动满足 GxP、ISO 或 SOX。

---

## 4. 领域模型与数据设计

### 4.1 核心关系

```mermaid
erDiagram
    TENANT ||--o{ ASSET : owns
    ASSET ||--o{ ASSET_DRAFT : edits
    ASSET ||--o{ ASSET_VERSION : freezes
    ASSET_VERSION ||--o{ VARIANT : parent
    VARIANT ||--o{ ASSET_VERSION : materializes
    ROLE_DEFINITION ||--o{ ROLE_PACKAGE : snapshots
    ROLE_PACKAGE ||--o{ ROLE_PACKAGE_ASSET : contains
    ASSET_VERSION ||--o{ ROLE_PACKAGE_ASSET : referenced_by
    ROLE_PACKAGE ||--o{ BUILD_ARTIFACT : builds
    BUILD_ARTIFACT ||--o{ EVALUATION_RUN : evaluates
    BUILD_ARTIFACT ||--o{ PACKAGE_RELEASE : releases
    EVALUATION_RUN ||--o{ PACKAGE_RELEASE : gates
    PACKAGE_RELEASE ||--o{ RUNTIME_ASSIGNMENT : desired
    NODE ||--o{ RUNTIME_INSTANCE : hosts
    RUNTIME_INSTANCE ||--o{ RUNTIME_ASSIGNMENT : runs
    TASK ||--o{ TASK_RUN : attempts
    PACKAGE_RELEASE ||--o{ TASK_RUN : pins
    RUNTIME_ASSIGNMENT ||--o{ TASK_RUN : executes
    TASK_RUN ||--o{ NORMALIZED_RUN_EVENT : emits
    TASK_RUN ||--o{ TOOL_INVOCATION : invokes
    TASK_RUN ||--o{ APPROVAL : requires
```

### 4.2 数据通用规范

- 主键使用全局唯一且不可读的 ID，如 ULID/UUID；业务标识在租户内唯一。
- 所有权威业务表包含 `tenant_id`、`created_at`、`created_by`；可变表包含 `revision`。
- 时间统一 UTC ISO 8601，界面按用户时区展示。
- 摘要统一 `sha256:<lowercase hex>`，签名另存算法、keyId 和签名值。
- 大内容使用对象存储 `objectUri + size + digest`，数据库只保存元数据。
- 多租户唯一键和外键必须包含 tenant 维度，避免跨租户引用。
- 删除优先使用生命周期状态；历史证据引用对象禁止级联物理删除。

### 4.3 核心表设计

以下字段为最小逻辑模型，物理实现可增加审计和分区字段。

| 表 | 关键字段 | 关键约束与索引 |
|---|---|---|
| tenants | id、code、name、status、policy | code 唯一 |
| users | id、tenant_id、external_id、display_name、status | `(tenant_id, external_id)` 唯一 |
| assets | id、tenant_id、asset_type、asset_key、name、owner_id、classification、status | `(tenant_id, asset_type, asset_key)` 唯一 |
| asset_drafts | id、asset_id、base_version_id、content_uri、revision、updated_by | 每资产可有多个草稿；revision 乐观锁 |
| asset_versions | id、asset_id、tenant_id、version_label、content_uri、content_digest、schema_version、status、source_variant_id、provenance_json、created_at | `(asset_id, version_label)` 唯一；digest 校验；冻结后不可更新内容 |
| schema_details | version_id、format、dialect、namespace、compatibility_policy、validator_version | version_id 唯一并关联 AssetVersion |
| ontology_details | version_id、format、namespace、base_uri、validator_version、reasoner_profile | version_id 唯一；第一阶段 reasoner_profile 可为空 |
| ontology_terms | term_id、ontology_version_id、term_uri、term_type、labels_json、definition、status、replaced_by_uri | `(ontology_version_id, term_uri)` 唯一；URI 稳定 |
| ontology_relations | relation_id、ontology_version_id、subject_uri、predicate_uri、object_uri、constraints_json | 主体、谓词、客体和约束联合索引 |
| ontology_mappings | mapping_id、source_version_id、source_uri、target_version_id、target_uri、mapping_type、review_status、confidence、reviewed_by | 自动候选不能为生产确认；跨租户需授权 |
| asset_dependencies | dependency_id、tenant_id、source_version_id、target_version_id、relation_type、source_path、target_uri、required、compatibility_policy、review_status、dependency_digest、provenance_json | 禁止硬依赖循环；source/target 与路径联合唯一；跨租户需显式共享 |
| dependency_analyses | analysis_id、tenant_id、changed_version_id、dependency_snapshot_digest、impact_json、compatibility_result、created_at | 只读分析快照，不自动升级下游 |
| variants | id、asset_id、parent_version_id、name、overlay_json、merge_rules、applicable_scope、revision、status | 父版本固定；overlay 按类型校验 |
| knowledge_sources | id、tenant_id、provider_type、external_ref、owner_id、acl_policy_id、status | 不保存明文凭据 |
| knowledge_snapshots | id、source_id、external_snapshot_ref、query_policy_version、acl_version、replayability、digest | 外部代次必须可定位 |
| role_definitions | id、tenant_id、role_key、name、definition_json、owner_id、revision、status | `(tenant_id, role_key)` 唯一 |
| role_packages | id、role_definition_id、role_definition_revision、version_label、package_uri、package_digest、runtime_requirements、evaluation_spec、created_at | 内容不可变；版本唯一 |
| role_package_assets | role_package_id、asset_version_id、usage_type、resolved_config_json | 联合主键；禁止悬空引用 |
| build_artifacts | id、tenant_id、role_package_id、runtime_type、runtime_version、compiler_version、artifact_uri、dependency_manifest_uri、content_digest、build_log_uri、build_status、created_at | 同输入可重复构建比较；内容不可变 |
| evaluation_runs | id、tenant_id、artifact_id、content_digest、dataset_version、gate_version、baseline_artifact_id、status、result_uri、started_at、finished_at | digest 必须与 artifact 一致 |
| gate_decisions | id、evaluation_run_id、decision、reasons_json、metrics_uri、decided_at | 安全硬门禁不可被总分覆盖 |
| release_workflows | id、tenant_id、role_package_id、artifact_id、evaluation_run_id、current_step、failure_reason、retry_count、revision | 编排构建前和评估阶段；Artifact 尚未生成时允许为空 |
| package_releases | id、tenant_id、artifact_id、content_digest、evaluation_run_id、approval_id、approved_scope_json、rollout_policy_json、rollback_policy_json、release_signature、status、paused_from_status、previous_successful_release_id、rollback_of_release_id、revision | artifact/digest/eval 一致；回滚创建新发布记录；revision 乐观锁 |
| release_targets | id、package_release_id、runtime_instance_id、batch_no、desired_action、observed_status、last_error、updated_at | 同一发布与实例唯一 |
| nodes | id、tenant_id、site_id、node_key、certificate_fingerprint、agent_version、status、last_heartbeat_at | 节点证书与 tenant 绑定 |
| runtime_instances | id、node_id、tenant_id、instance_key、runtime_type、runtime_version、adapter_version、state、capabilities_json、observed_at | `(node_id, instance_key)` 唯一 |
| runtime_assignments | id、runtime_instance_id、role_id、desired_release_id、observed_artifact_id、observed_digest、state、accept_new_tasks、quota_json、revision | 实例＋岗位唯一 |
| tasks | id、tenant_id、task_key、requester_id、role_id、input_ref、data_scope、priority、status、revision | 创建支持幂等键 |
| task_runs | id、task_id、tenant_id、package_release_id、artifact_id、build_digest、runtime_assignment_id、context_snapshot_id、state、checkpoint_ref、result_ref、trace_id、started_at、ended_at | digest 与 release 一致；状态条件更新 |
| tool_invocations | id、task_run_id、tool_version_id、idempotency_key、payload_hash、authz_decision_id、approval_id、status、result_ref、business_receipt、duration_ms | 写工具幂等键唯一；保留业务凭证 |
| normalized_run_events | event_id、tenant_id、task_run_id、event_type、schema_version、occurred_at、payload_ref、raw_event_type、adapter_version、trace_id | event_id 唯一；按 task_run/time 分区或索引 |
| context_snapshots | id、task_run_id、stable_asset_versions、work_context_refs、runtime_context_hash、injection_manifest_uri、created_at | 敏感原文不默认入库 |
| policy_versions | id、tenant_id、policy_key、version_label、policy_uri、policy_digest、status | 发布内容不可变 |
| authorization_decisions | id、subject、resource、action、environment_json、policy_version、decision、reason、decided_at | 允许和拒绝均记录 |
| policy_leases | id、tenant_id、runtime_instance_id、assignment_id、actions_json、data_scope_json、issued_at、expires_at、signature、status | 高风险过期 fail-closed |
| approvals | id、tenant_id、approval_type、subject_ref、payload_hash、policy_version、status、expires_at | 已决策不可改；新决策追加 |
| approval_decisions | id、approval_id、approver_id、decision、reason、decided_at、decision_signature | 审批人＋轮次防重复 |
| usage_events | event_id、task_run_id、model_route、price_version、usage_json、cost_json、occurred_at | event_id 唯一；只追加 |
| audit_events | event_id、tenant_id、actor、action、resource、request_id、trace_id、before_ref、after_ref、occurred_at、integrity_meta | 只追加；导出留审计 |
| outbox_events | id、aggregate_type、aggregate_id、event_type、payload、status、retry_count、available_at | 与业务同事务写入 |
| commands | command_id、tenant_id、target_node_id、target_instance_id、type、payload_hash、expires_at、signature、status、revision | command_id 唯一；白名单类型 |
| command_receipts | id、command_id、node_id、status、observed_state_ref、error_json、received_at | 同一命令同一阶段幂等 |

### 4.4 关键不变量

1. `BuildArtifact.rolePackageId` 对应的 RolePackage 必须完整且不可变。
2. EvaluationRun、PackageRelease 和 TaskRun 的 digest 必须等于 BuildArtifact digest。
3. PackageRelease 的 EvaluationRun 必须属于同一 Artifact，且 GateDecision 为通过。
4. TaskRun 只能引用同一租户、同一岗位的 Release 和 Assignment。
5. AssetVersion、RolePackage、BuildArtifact 的内容字段冻结后不可更新。
6. Variant 物化产生的 AssetVersion 必须记录物化器版本和来源 revision。
7. 已发生 ToolInvocation 不随配置回滚删除，业务补偿另建调用和凭证。
8. 所有事件、回执、命令和用量按业务唯一键幂等，不能仅靠消息中间件去重。
9. 实例 `ready` 必须同时满足心跳、摘要、能力和必要依赖条件。
10. 工作上下文和实时上下文不得伪装成稳定 AssetVersion。

### 4.5 摘要、签名与证据链

**摘要职责**

- `asset contentDigest`：识别单项资产版本内容。
- `packageDigest`：识别 Runtime 中立 RolePackage 及全部固定引用。
- `BuildArtifact contentDigest`：识别最终 Runtime 产物、依赖清单和构建配置。
- `payloadHash`：识别一次工具或审批动作的具体参数。
- `contextHash`：识别一次实际上下文注入结果。

这些摘要不可互相替代。审批和 TaskRun 最终必须能追溯到 BuildArtifact digest。

**签名建议**

- 构建侧签名证明产物由受信编译器生成。
- 发布侧签名证明指定 Artifact、评估和批准范围已获授权。
- 节点同时校验签名、证书链、有效期、租户和目标匹配。
- 密钥保存在受控密钥系统，节点只保存验证公钥或受控信任根。

---

## 5. 核心流程与状态设计

### 5.1 资产创建与 Variant 物化

```mermaid
sequenceDiagram
    actor U as 资产管理员
    participant A as Asset Service
    participant V as Variant Service
    participant O as 对象存储
    U->>A: 保存 AssetDraft
    A->>A: Schema/敏感信息/依赖校验
    U->>A: 冻结版本
    A->>O: 写入不可变内容
    A-->>U: AssetVersion + contentDigest
    U->>V: 创建 Variant(parentVersionId)
    V->>V: 校验覆盖白名单与适用范围
    U->>V: 物化 Variant
    V->>A: 生成新 AssetVersion
    A-->>U: versionId + materializationReport
```

父版本更新只产生“可 rebase”提示，不改变 Variant。rebase 后必须展示差异和冲突。

### 5.2 构建、评估与发布

```mermaid
sequenceDiagram
    actor R as 岗位负责人
    participant P as Role Service
    participant B as Build Service
    participant E as Evaluation Service
    participant A as Approval Service
    participant L as Release Service
    R->>P: 从 RoleDefinition 生成 RolePackage
    P->>P: 解析并固定依赖闭包
    R->>B: 指定 Runtime 版本构建
    B-->>R: BuildArtifact + contentDigest
    B->>E: 对最终 Artifact 执行离线评估
    E-->>L: EvaluationRun + GateDecision
    L->>A: 提交同 digest 的发布审批
    A-->>L: ApprovalDecision + releaseSignature
    L->>L: Canary → OnlineEvaluate → Rollout → Active
```

**失效规则**：Artifact、评估集、Gate、Runtime 目标、批准范围或关键策略任一变化，系统必须明确指出哪些评估/审批失效，并阻止沿用旧凭证。

### 5.3 节点部署与原子激活

1. Release Service 更新 Assignment DesiredState，并写 Outbox。
2. 节点收到通知后主动拉取 manifest，不信任消息中的全部配置。
3. 校验发布签名、Artifact digest、租户、目标和兼容矩阵。
4. 下载到新目录，校验每个文件和依赖，不覆盖旧目录。
5. ExecutionAdapter 执行预加载和能力检查，准备新实例配置。
6. 暂停新 Assignment 调度，在受控切换点原子激活。
7. 运行就绪探针，回传 ObservedState 和部署回执。
8. 成功则保留旧产物用于回滚；失败则继续旧版本并上报错误。

部署成功以节点实际生效回执为准，不以 NATS 发送成功或文件下载成功为准。

### 5.4 任务执行

```mermaid
sequenceDiagram
    actor U as 业务用户
    participant T as Task Control
    participant P as PDP
    participant N as Node Agent
    participant D as DSH
    participant G as MCP Gateway/PEP
    participant E as Evidence Service
    U->>T: 创建 Task（Idempotency-Key）
    T->>P: 岗位与数据范围预检
    T->>T: 选择 Release/Assignment，创建 TaskRun
    T->>N: dispatchTask(commandId)
    N->>D: 固定版本启动
    D->>D: 组装上下文与 Checkpoint
    D->>G: 工具调用（payloadHash/approval）
    G->>P: 在线决策或校验有效租约
    G-->>D: 工具结果与业务凭证
    D-->>E: 原生事件经 Adapter 归一化
    D-->>T: 最终状态与结果引用
```

任务接受、开始、完成是不同事实。控制命令超时不能直接被解释为任务失败，应先查询实际状态并允许幂等重试。

### 5.5 离线运行与恢复

| 场景 | 节点行为 | 恢复后行为 |
|---|---|---|
| 中心短暂不可达 | 使用最后有效 Artifact 和策略 | 拉取 DesiredState，对账并补传 |
| NATS 不可达 | 事件写本地持久队列 | 按 eventId 补传，中心去重 |
| 低风险只读任务 | 租约、知识版本和配额有效时允许 | 上报完整证据 |
| 需要在线人工审批 | 无有效审批则拒绝 | 不因重连自动执行旧请求 |
| 高风险写操作 | 无有效动作租约则 fail-closed | 重新授权后创建新动作 |
| 租约过期/完整性失败 | 收紧权限或停止敏感任务 | 获取新签名租约后恢复 |
| Artifact 损坏 | 拒绝激活，保留旧版本 | 重新下载并校验 |

事件队列必须有容量、保留期和敏感数据策略；达到上限时告警并按数据分类采取停止新任务或丢弃低优先级遥测等明确策略，不能无提示覆盖关键审计。

### 5.6 回滚与补偿

**配置回滚**

```text
选择上一成功且仍兼容的 BuildArtifact
→ 校验当前 Runtime/策略兼容及原评估可复用性
→ 创建 rollback PackageRelease 并完成所需审批
→ 更新 Assignment DesiredState
→ 节点准备旧 Artifact（本地存在则复用）
→ 原子激活并验证
→ 新任务使用新的 rollback PackageRelease
```

**业务补偿**

- 写工具注册时声明幂等、结果核实和补偿能力。
- 每次写入保存 businessReceipt 和 payloadHash。
- 补偿是新的受控业务动作，需要独立授权、审批和审计。
- 不可补偿动作必须在资产和审批页面显著标记。
- 不得通过重放旧消息自动补偿或重复写业务系统。

---

## 6. API 详细设计

### 6.1 通用契约

- 基础路径：`/api/v1`，页面路由与 API 路由分离。
- 查询：HTTPS；发布通知、事件和台账使用 NATS JetStream。
- 列表：`limit`、`cursor`、`sort` 和业务过滤，返回 `{items, nextCursor}`。
- 创建：支持 `Idempotency-Key`，服务端保存请求摘要和首个结果；同键不同载荷返回冲突。
- 更新：携带 `revision` 或 `If-Match`，不匹配返回 `409 REVISION_CONFLICT`。
- 异步操作：返回 `operationId`，可查询进度、结果和结构化错误。
- 时间：UTC ISO 8601；ID、digest、schemaVersion 不根据展示层转换。
- 错误：包含业务码、可读消息、requestId 和必要 details，不暴露 SQL、堆栈和秘密。
- 所有写操作由服务端获取认证主体，不能信任客户端传入的 actorId。

**错误格式**

```json
{
  "error": {
    "code": "RELEASE_DIGEST_MISMATCH",
    "message": "发布摘要与构建产物不一致",
    "requestId": "req-01J...",
    "details": {
      "artifactId": "ba-01J..."
    }
  }
}
```

### 6.2 资产与知识 API

| 方法与路径 | 用途 | 关键规则 |
|---|---|---|
| `POST /assets` | 创建 Asset 与首个 Draft | 资产类型和 key 租户内唯一 |
| `GET /assets` | 资产目录 | 类型、owner、标签、状态筛选 |
| `GET /assets/{assetId}` | 资产详情 | 包含版本与引用摘要 |
| `PUT /assets/{assetId}/drafts/{draftId}` | 保存草稿 | revision 乐观锁 |
| `POST /assets/{assetId}/drafts/{draftId}/freeze` | 冻结 AssetVersion | 返回 digest；异步校验可返回 operation |
| `GET /assets/{assetId}/versions` | 版本列表 | 不使用 latest 代替明确 ID |
| `GET /asset-versions/{versionId}/references` | 引用列表 | 返回岗位、构建和部署引用 |
| `GET /asset-versions/{versionId}/dependencies` | 依赖图谱 | direction、depth、relationType 和版本过滤 |
| `POST /asset-versions/{versionId}/impact-analysis` | 变更影响分析 | 返回 analysisId，不自动升级下游 |
| `POST /assets/dependency-validation` | 依赖闭包与循环校验 | 返回完整冲突路径和兼容证据 |
| `POST /schemas/validate` | Schema 解析与示例校验 | 指定 format、dialect 和 validatorVersion |
| `POST /schemas/compatibility-check` | Schema 版本兼容检查 | 指定使用方向和兼容策略 |
| `GET /schemas/{assetId}/diff` | Schema 结构化差异 | 展示字段路径和变化级别 |
| `GET /ontologies/{assetId}/terms` | 本体术语列表 | URI、类型、状态和同义词筛选 |
| `GET /ontologies/{assetId}/graph` | 本体关系图 | 限制深度和节点数，支持列表降级 |
| `POST /ontologies/{assetId}/mappings` | 创建语义映射候选 | 自动候选默认待评审 |
| `POST /ontology-mappings/{mappingId}/review` | 评审语义映射 | 记录评审人和来源证据 |
| `POST /asset-versions/{versionId}/deprecate` | 废弃版本 | 不删除历史；先执行影响分析 |
| `POST /assets/{assetId}/variants` | 创建 Variant | 固定 parentVersionId |
| `POST /variants/{variantId}/materialize` | 物化为 AssetVersion | 同输入幂等；冲突返回 details |
| `POST /variants/{variantId}/rebase` | 更换父版本 | 生成新 revision，不静默生效 |
| `GET /variants/{variantId}/diff` | 派生差异 | 展示父版本、overlay 和冲突 |
| `POST /connectors` | 注册 Connector | secretRef 校验 |
| `POST /connectors/{id}/check` | 真实健康检查 | 返回分层检查结果 |
| `POST /connectors/{id}/discover` | 发现 Tool 差异 | 不直接覆盖已发布版本 |
| `GET /tools/{id}/versions` | Tool 版本与 Schema | 支持风险和数据范围筛选 |
| `POST /knowledge/sources` | 接入知识源 | 保存外部引用和 ACL |
| `POST /knowledge/sources/{id}/snapshots` | 登记知识快照 | 记录可回放性 |
| `POST /knowledge/search-test` | 权限检索测试 | 返回引用和策略版本 |
| `POST /contexts/validate` | 上下文冲突和预算校验 | 返回结构化问题 |
| `POST /contexts/preview` | 模拟组合注入 | 重新执行权限过滤 |
| `POST /context-providers/{id}/resolve-test` | Provider 契约测试 | 不返回秘密 |

### 6.3 岗位、构建与发布 API

| 方法与路径 | 用途 | 关键规则 |
|---|---|---|
| `POST /roles` | 创建 RoleDefinition | 岗位 key 唯一 |
| `PUT /roles/{roleId}` | 编辑岗位 | revision 乐观锁 |
| `POST /roles/{roleId}/validate` | 校验岗位 | 不生成发布包 |
| `POST /roles/{roleId}/packages` | 冻结 RolePackage | 固定完整依赖闭包 |
| `GET /role-packages/{id}/manifest` | 查看岗位包 | 包含所有 versionId |
| `POST /role-packages/{id}/builds` | 创建构建 | 指定 runtimeVersion/compilerVersion |
| `GET /build-artifacts/{id}` | 构建详情 | 返回 digest、日志和依赖 |
| `POST /build-artifacts/{id}/evaluations` | 启动离线评估 | 绑定 digest、dataset 和 gate |
| `GET /evaluation-runs/{id}` | 评估结果 | 指标可下钻到证据 |
| `POST /package-releases` | 创建发布申请 | 仅接受构建和评估通过的 Artifact |
| `POST /package-releases/{id}/approvals` | 提交审批 | 生成 payloadHash |
| `POST /package-releases/{id}/approve` | 审批通过 | 校验范围、职责分离和 digest |
| `POST /package-releases/{id}/reject` | 审批拒绝 | 必须填写原因 |
| `POST /package-releases/{id}/canary` | 启动灰度 | 目标必须在 approvedScope 内 |
| `POST /package-releases/{id}/rollout` | 下一批/扩大发布 | 在线门禁通过 |
| `POST /package-releases/{id}/pause` | 暂停发布 | 不自动终止运行中任务 |
| `POST /package-releases/{id}/rollback` | 创建回滚发布 | 选择兼容历史 Artifact，生成新的 rollback PackageRelease |
| `GET /package-releases/{id}/targets` | 发布收敛详情 | 显示实际 digest 和错误 |

### 6.4 Fleet、任务与证据 API

| 方法与路径 | 用途 | 关键规则 |
|---|---|---|
| `POST /nodes/enrollment-tokens` | 创建注册令牌 | 一次性、短期、绑定站点 |
| `POST /nodes/enroll` | 节点注册 | 证书签发与轮换 |
| `GET /nodes` | 节点列表 | 站点、状态、版本筛选 |
| `GET /runtime-instances` | 实例列表 | 能力与 Assignment 下钻 |
| `GET /runtime-instances/{id}/desired-state` | 查询目标状态 | 运维权限 |
| `GET /runtime-instances/{id}/observed-state` | 查询实际状态 | 不只用心跳判断 |
| `PUT /runtime-assignments/{id}/desired-release` | 设置岗位目标 Release | 通过 Release Service 校验 |
| `POST /runtime-instances/{id}/pause-new-tasks` | 暂停接新任务 | 异步命令 |
| `POST /runtime-instances/{id}/resume-new-tasks` | 恢复接新任务 | 就绪后生效 |
| `POST /runtime-instances/{id}/diagnostics` | 收集诊断 | 数据分类与脱敏 |
| `POST /tasks` | 创建 Task | 授权预检和幂等 |
| `POST /tasks/{taskId}/runs` | 启动新 TaskRun | 固定 Release/Assignment |
| `GET /task-runs/{id}` | 运行详情 | 包含证据和状态历史 |
| `POST /task-runs/{id}/pause` | 请求暂停 | 返回 commandId |
| `POST /task-runs/{id}/resume` | 请求恢复 | 指定有效 Checkpoint |
| `POST /task-runs/{id}/cancel` | 请求取消 | 幂等命令 |
| `POST /tasks/{taskId}/retry` | 重试 | 创建新 TaskRun |
| `GET /ledger` | 台账检索 | 数据范围与脱敏 |
| `GET /task-runs/{id}/timeline` | 统一时间线 | 按 traceId 关联 |
| `POST /evidence/events:batch` | 节点批量补传 | eventId 幂等、限量 |
| `GET /usage/summary` | 用量成本汇总 | 显示口径与价格版本 |
| `POST /eval-cases/from-task-run` | 失败转评测用例 | 脱敏和评审 |
| `POST /authz/check` | 授权查询 | 默认拒绝、记录理由 |
| `POST /approvals/{id}/decisions` | 动作审批 | payloadHash 和有效期 |
| `GET /audit/events` | 审计查询 | 额外审计权限 |
| `POST /audit/exports` | 异步审计导出 | 游标、完整性和导出审计 |

### 6.5 关键请求示例

**创建构建**

```json
{
  "runtimeType": "dsh",
  "runtimeVersion": "0.2.x-verified",
  "compilerVersion": "dsh-compiler-1.0.0",
  "buildProfile": "production"
}
```

**节点事件批量上报**

```json
{
  "nodeId": "node-01",
  "runtimeInstanceId": "dsh-01",
  "events": [
    {
      "eventId": "evt-01J...",
      "eventType": "task.tool.completed",
      "schemaVersion": "1.0",
      "taskRunId": "run-01",
      "occurredAt": "2026-10-27T01:00:00Z",
      "payloadRef": "object://evidence/evt-01J..."
    }
  ]
}
```

批量响应逐项返回 `accepted / duplicate / rejected / retryable`，不能因单条坏消息丢失整批状态。

### 6.6 权限与状态错误码

| 错误码 | HTTP | 含义 |
|---|---:|---|
| `AUTHZ_DENIED` | 403 | 无功能或数据范围权限 |
| `CAPABILITY_UNSUPPORTED` | 409 | Runtime 不支持目标能力 |
| `ASSET_DEPENDENCY_CONFLICT` | 422 | 依赖或 Variant 合并冲突 |
| `RELEASE_DIGEST_MISMATCH` | 409 | 发布、评估或执行摘要不一致 |
| `RELEASE_APPROVAL_STALE` | 409 | 审批已因内容变化失效 |
| `RELEASE_GATE_FAILED` | 422 | 评估门禁未通过 |
| `TASK_RUN_INVALID_TRANSITION` | 409 | 非法任务状态流转 |
| `REVISION_CONFLICT` | 409 | 乐观锁冲突 |
| `IDEMPOTENCY_PAYLOAD_MISMATCH` | 409 | 同幂等键不同载荷 |
| `POLICY_LEASE_EXPIRED` | 403 | 离线租约过期 |
| `APPROVAL_PAYLOAD_MISMATCH` | 409 | 批准后参数被修改 |
| `NO_ELIGIBLE_RUNTIME` | 422 | 无满足能力和数据要求的实例 |

---

## 7. Runtime 与控制协议

### 7.1 CapabilityDeclaration

```json
{
  "runtimeType": "dsh",
  "runtimeVersion": "0.2.x-verified",
  "adapterVersion": "dsh-adapter-1.0.0",
  "schemaVersion": "1.0",
  "capabilities": {
    "artifactDeploy": "supported",
    "atomicActivate": "supported",
    "versionReport": "supported",
    "taskPause": "unknown",
    "checkpointRestore": "unknown",
    "policyEnforcement": "supported",
    "offlineLease": "unsupported",
    "normalizedEvents": "supported"
  },
  "limits": {
    "maxArtifactBytes": 0,
    "supportedEventSchemas": ["1.0"]
  }
}
```

能力值为 `supported / degraded / unsupported / unknown`。`unknown` 不得按支持处理；高风险功能要求 `supported`。页面和发布校验都消费同一能力声明，不能各自硬编码。

### 7.2 ExecutionAdapter 契约

```text
getCapabilities() → CapabilityDeclaration
validateArtifact(artifactRef) → ValidationReport
deploy(artifactRef, assignment) → DeploymentReceipt
activate(artifactRef, assignment) → ActivationReceipt
rollback(assignment, previousArtifactRef) → ActivationReceipt
reconcile(assignment) → ObservedRuntimeState
startTask(taskRunSpec) → TaskReceipt
pauseTask / resumeTask / cancelTask(taskRunId) → CommandReceipt
getCheckpoint / restoreCheckpoint(taskRunId, checkpointRef)
normalizeEvent(nativeEvent) → NormalizedRunEvent
```

所有方法必须：

- 使用受支持的 DSH SDK/API 和配置机制；
- 不支持时返回明确 `unsupported`，不能模拟成功；
- 幂等处理重复 commandId 或 taskRunId；
- 保留原生错误码、rawEventType 和 adapterVersion；
- 不将 DSH 内部对象泄漏到控制面核心 API。

### 7.3 控制命令

```json
{
  "commandId": "cmd-01J...",
  "schemaVersion": "1.0",
  "tenantId": "plantA",
  "targetNodeId": "node-01",
  "targetRuntimeInstanceId": "dsh-01",
  "type": "activateArtifact",
  "payloadRef": "object://commands/cmd-01J...",
  "payloadHash": "sha256:...",
  "issuer": "release-service",
  "issuedAt": "2026-10-27T01:00:00Z",
  "expiresAt": "2026-10-27T01:10:00Z",
  "signature": "..."
}
```

白名单：`deployArtifact`、`activateArtifact`、`rollbackArtifact`、`pauseNewTasks`、`resumeNewTasks`、`pauseTask`、`resumeTask`、`cancelTask`、`refreshPolicy`、`rotateCredential`、`collectDiagnostics`。

节点必须校验签名、目标、有效期、Schema、payloadHash 和权限；禁止任意 shell、任意脚本和未审查远程操作。

### 7.4 NormalizedRunEvent

| 字段组 | 字段 |
|---|---|
| 标识 | eventId、eventType、schemaVersion、tenantId、traceId |
| 来源 | nodeId、runtimeInstanceId、taskRunId、sessionId、rawEventType、adapterVersion |
| 版本 | packageReleaseId、assetSnapshotId、buildDigest、runtimeVersion |
| 治理 | policyDecisionId、approvalId、dataClassification |
| 结果 | durationMs、usage、resultRef、errorCode |
| 时间 | occurredAt、receivedAt、sequence |

标准事件族：

```text
task.started / task.completed / task.failed / task.cancelled
task.paused / task.resumed / checkpoint.created
tool.requested / tool.completed / tool.failed
authz.allowed / authz.denied
approval.requested / approval.decided
knowledge.retrieved / context.injected
model.completed / usage.recorded
runtime.artifact.activated / runtime.health.changed
```

事件只追加；大 payload 使用受控对象引用。节点持久化队列补传，中心按 eventId 幂等。raw payload 的保留和访问按数据分类单独控制。

---

## 8. 安全与权限详细设计

### 8.1 授权模型

授权输入：

```text
Subject：用户、服务账号、节点、岗位
Resource：资产、知识、业务对象、工具、实例、任务
Action：view/edit/freeze/build/approve/deploy/execute/read/write/export
Environment：租户、站点、时间、网络、Runtime、数据分类
Context：TaskRun、Release、数据范围、风险、审批、租约
```

决策顺序：

1. 租户和主体状态校验；
2. RBAC 功能权限；
3. ABAC 资源、站点、业务对象和数据分类；
4. 岗位与 Tool 白名单；
5. 风险、审批、租约和环境约束；
6. 默认拒绝并记录 policyVersion 与原因。

中央 PDP 负责权威策略和在线决策；本地 PEP 在 Runtime、知识访问、MCP Gateway 和业务 API 实际位置执行。资产可见不意味着可在所有工厂执行。

### 8.2 离线授权租约

租约包含租户、实例、Assignment、岗位、动作、数据范围、签发时间、到期时间、配额、策略摘要和签名。

- 只读知识与分析：本地知识版本、ACL 和租约有效时允许。
- 一般低风险工具：按缓存策略、配额和离线白名单执行。
- 在线人工审批：无法验证有效审批时拒绝。
- 高风险写：必须具备针对具体动作的签名租约，否则 fail-closed。
- 策略过期、签名失败或本地状态被篡改：禁止敏感操作。
- 离线环境不承诺即时撤权；通过短租约、动作白名单和恢复后对账降低窗口。

### 8.3 凭据与秘密

- 所有资产、Variant、RolePackage、BuildArtifact 和普通日志只允许保存 `secretRef`。
- 凭据由 Gateway、Provider 或受控运行时组件在实际调用时解析。
- API 默认不返回 secretRef 的可解析内容，只返回引用名称和状态。
- 构建和诊断执行秘密扫描；发现秘密时构建失败并安全清理临时文件。
- 凭据轮换不改变资产内容 digest，但会产生新的凭据版本和运行审计；是否要求重新发布由策略决定。

### 8.4 供应链与数据出口

- 固定编译器、DSH、Adapter 和插件版本，维护兼容矩阵和来源。
- 保存依赖清单、许可证、构建日志和签名，支持重建与审计。
- 节点校验产物摘要和签名，禁止侧载未批准配置。
- 审查 DSH Profile、Provider、遥测插件和 SDK 的外发路径，必要时抓包验证。
- 生产采用出口白名单；本地部署不等于数据必然不出企业。
- 原始对话、附件、知识命中和敏感业务内容按分类集中前脱敏或加密。

### 8.5 审计查看与导出

审计员并不自动拥有业务原文权限。原文访问、批量导出和跨租户查询均需要独立权限并再次记录审计。导出文件具备有效期、摘要和下载记录。

---

## 9. 管理控制台与交互设计

### 9.1 信息架构

控制台采用七个工作区，API 路径不与页面路径绑定。

| 工作区 | 二级页面 | 主要用户 |
|---|---|---|
| 总览 | 平台健康、发布漂移、任务异常、审批积压、成本风险 | 管理员、运维、业务负责人 |
| 资产中心 | 资产目录、MCP/Tool、Skill/Prompt/规则、Schema、本体、Variant、统一依赖图谱与影响分析 | 资产管理员、领域专家、语义管理员 |
| 知识与上下文 | 知识源、快照、检索测试、稳定上下文、ContextProvider、注入预览 | 知识管理员、领域专家 |
| 岗位与发布 | RoleDefinition、RolePackage、BuildArtifact、评估、审批、PackageRelease | 岗位负责人、评估人员、审批人 |
| 运行中心 | Node、RuntimeInstance、Assignment、Task、TaskRun、台账 | 节点运维、业务用户 |
| 评估与运营 | 评测集、EvaluationRun、Gate、L0–L3、用量、成本、反馈 | 评估人员、业务负责人 |
| 治理中心 | 用户组织、角色、策略、审批、租约、审计、系统配置 | 管理员、审计员 |

### 9.2 页面通用状态

每个页面必须区分：

- 加载中：显示骨架或进度，不展示误导性空状态；
- 空数据：说明是否因无数据或筛选条件导致，并提供合法下一步；
- 加载失败：展示 requestId 和重试，不把失败显示为零；
- 无权限：不泄露资源是否存在及敏感字段；
- 能力不支持：根据 CapabilityDeclaration 禁用并说明原因；
- 部分降级：某个指标或依赖失败时保留其他可用区域；
- 异步处理中：明确“请求已受理”和“实际已生效”的区别。

所有写按钮在提交中防重复；业务成功后才显示成功并清理表单。列表统一筛选、游标分页、刷新和详情下钻；危险操作显示影响范围和二次确认。

### 9.3 关键页面设计

#### 资产目录与详情

目录支持按 MCP、Skill、Prompt、规则、知识、上下文、Schema、Ontology 和策略筛选，并提供“依赖异常、待评审映射、存在下游生产引用”等业务过滤器。列表同时显示当前版本、直接依赖数、下游引用数、健康状态和 owner。

资产详情采用“概览—版本—Variant—Schema/语义—依赖—引用—评估—审计”页签，按资产类型隐藏不适用页签。版本对比同时显示内容、依赖、来源和权限变化；引用页展示受影响的 RolePackage、BuildArtifact 和部署范围。

#### Schema 工作台

- 左侧为 Schema 列表和版本树，中间为结构化字段/源码视图，右侧为语义绑定、依赖和校验结果。
- 字段树展示类型、必填、约束、OntologyTerm 绑定和下游使用；源码与字段树修改必须保持同步。
- 版本 diff 以字段路径呈现，不只显示文本高亮；兼容结论明确 backward/forward/full 和使用方向。
- “解析校验”“示例校验”“兼容检查”分步展示证据，失败定位到字段路径。
- 冻结前展示依赖闭包、循环路径和下游影响，不能用一个成功提示掩盖警告。

#### 本体工作台

- 提供术语列表、关系图、映射和版本四个主视图；关系图必须可切换为可访问的列表。
- 术语详情显示稳定 URI、定义、同义词、单位、domain/range、约束和替换关系。
- 映射工作队列区分待评审、人工确认和自动候选，展示来源、置信度和证据。
- 废弃术语前显示 Schema 字段、知识、Skill、上下文和岗位影响，并支持设置 replacedBy。
- 大型本体按术语检索和局部分层展开，不一次性渲染全部节点。

#### 统一依赖图谱与影响分析

- 默认以当前 AssetVersion 为中心，展示上游/下游一层，支持按深度、关系类型、资产类型和生产范围展开。
- 实线表示生产硬依赖，虚线表示弱语义关联，派生关系使用独立线型和图例；不能只靠颜色区分。
- 点击节点打开版本、owner、状态和兼容信息；点击边显示 sourcePath、relationType、required 和评审证据。
- 循环、缺失、废弃和跨租户风险同时显示文本标记；提供定位完整路径和列表视图。
- 影响分析按“直接资产—间接岗位包—构建与发布—运行实例”分层展示，并明确分析快照时间。
- “生成新版本”“重新评估”“申请废弃”等动作必须与只读影响分析分离，不能点击图谱即自动升级。

#### Variant 编辑器

- 左侧固定父版本，右侧显示 overlay 和物化预览；
- 只允许编辑白名单字段，禁止直接编辑安全策略；
- rebase 时展示父版本差异、合并冲突和受影响岗位；
- “保存 Variant”和“物化 AssetVersion”为两个独立动作；
- 页面不得提供“直接部署 Variant”。

#### 岗位定义页

- 基本信息、输入输出、资产需求、编排、权限、上下文、模型、评测分步编辑；
- 保存 RoleDefinition 不等于生成 RolePackage；
- 生成岗位包前展示依赖解析结果，所有版本固定后可查看 Manifest；
- 引用 deprecated、越权或不兼容资产时给出具体路径。

#### 构建详情页

展示 RolePackage、Runtime/Compiler 版本、构建状态、日志、依赖清单、产物 digest、确定性对比和评估入口。秘密扫描、兼容检查或构建失败必须可定位到步骤。

#### 发布详情页

```text
Artifact 摘要 → 离线评估 → 审批 → 灰度批次 → 在线门禁 → 全量/激活
```

页面固定显示 `contentDigest`，任何评估或审批失效都显著提示。目标列表显示 Desired/Observed、实际 digest、回执和最后错误；回滚按钮必须选择目标 Release 并说明运行中任务不会自动迁移。

#### 实例详情页

- 顶部同时显示 Node 健康、RuntimeInstance 状态和各 Assignment 状态；
- 版本区域对比目标 Release 与实际 Artifact；
- 能力区域来自 CapabilityDeclaration；
- 运维操作只显示命令白名单且显示 commandId、有效期和回执；
- 注销、暂停和诊断均需权限与审计。

#### TaskRun 详情页

时间线关联任务状态、模型、工具、知识、上下文、授权、审批和错误。默认显示摘要；原文和敏感附件需要额外权限。重试明确生成新 TaskRun，并让用户选择已批准的版本策略。

### 9.4 可访问性与可解释性

- 状态不能只用颜色表达，需有文本和图标。
- 所有失败提供业务原因、关联 ID 和可执行建议，不展示内部堆栈。
- 所有指标提供口径、时间窗和数据更新时间。
- 所有自动门禁提供命中规则和证据链接。
- 高风险操作显示数据范围、目标环境和影响实例，不仅显示一个确认框。

### 9.5 完整高保真原型与验证基线

完整原型位于独立工程 `asset-center-ui`，采用 React、TypeScript 和 Vite，实现七个工作区及系统设置。跨工作区复用发布、任务、审批、评估和成本视图，共覆盖 **38 个唯一视图**：

| 区域 | 已实现的页面范围 |
|---|---|
| 总览 | 平台健康与运营总览，以及发布漂移、任务异常、审批积压、成本风险下钻 |
| 资产中心 | 资产目录、MCP 连接器、Skill/Prompt/规则、Variant、Schema、本体、统一依赖图谱、影响分析，以及七类资产的多步注册向导 |
| 创作与建模 Studio | Tool Studio、Skill Studio、Knowledge Studio、AI Modeling Studio，提供 AI 辅助建议、人工采纳、确定性校验与草稿创建 |
| 知识与上下文 | 知识源、知识快照、权限检索测试、稳定上下文、ContextProvider、组合与注入预览 |
| 岗位与发布 | RoleDefinition、RolePackage、BuildArtifact、EvaluationRun/Gate、发布审批、PackageRelease |
| 运行中心 | Node/RuntimeInstance、Assignment、Task/TaskRun、运行台账 |
| 评估与运营 | L0–L3 运营分析、评测集、EvaluationRun/Gate、用量与成本、人工反馈与改进 |
| 治理中心 | 用户/组织/角色、策略与授权、审批中心、离线授权租约、审计事件 |
| 系统设置 | 部署与兼容、身份与职责分离、构建与签名、证据保留、通知与告警配置 |

资产注册覆盖 MCP、Skill、Schema、Ontology、Knowledge、Context、Prompt 七类资产，采用“基本信息→来源与契约→治理与验证→确认注册”四步流程。各类型使用独立必填字段与契约配置；注册前必须完成确定性校验，成功后仅创建 `0.1.0-draft`，不自动形成生产版本。

Tool Studio 覆盖 Manifest、输入输出 Schema、固定 Fixture 测试与契约校验；Skill Studio 覆盖指令编辑、依赖契约、固定回归和人工复核；Knowledge Studio 覆盖文档解析、证据块元数据、ACL 验证、候选快照与权限检索。三类 Studio 的 AI 输出均为待采纳建议，不自动覆盖资产正文或验证结果。

AI Modeling Studio 遵循“可信结构事实→数据契约／语义模型／映射规则”的分层流程：确定性程序先提取源结构事实并记录 `sourceSnapshotId`、解析器与摘要，再分别生成和验证 JSON Schema、OWL、SHACL、R2RML。JSON Schema 负责 JSON 数据结构与验证，OWL 表达领域概念和关系，SHACL 检查 RDF 图约束，R2RML 表达关系数据库到 RDF 的映射，四者不可互相替代。AI 仅生成语义映射候选；候选未经人工确认或拒绝时联合验证阻断，全部处理后才允许分别创建四类资产草稿。

原型还实现通用数据行证据展开、资产检查器、全局搜索、Schema 校验与结构化差异、本体映射人工确认、依赖图缩放与列表降级、权限检索、上下文组合、岗位依赖解析与岗位包冻结、确定性构建比较、发布审批与灰度、实例受控命令回执、TaskRun 暂停请求、新建任务、L0–L3 切换和系统配置保存等交互。通用页面切换时隔离查询、筛选和展开状态，避免跨页面串用。

**原型边界**：当前交付为高保真前端原型，数据、AI 建议、资产注册、解析、校验与写操作均为本地模拟，尚未接入真实后端或外部模型；页面中的建议、审批、发布、暂停、保存和权限结果不代表真实领域事实，不替代真实 AI 服务、API、持久化、身份鉴别、策略执行、签名和节点回执。生产实现仍须遵守第 9.2 节的加载、空数据、失败、无权限、能力不支持、降级和异步处理状态要求。

**最终验证基线**：ESLint 通过；TypeScript 与 Vite 生产构建通过；浏览器自动回归覆盖 38/38 个唯一视图，71/71 项检查通过，运行时错误为 0；40 张截图（38 张页面截图与 2 张 Schema 注册向导截图）及关键页面全尺寸视觉复核完成。验证结果保存在 `asset-center-ui/ui-validation/validation-result.json`，临时验证服务在测试结束后关闭。

---

## 10. 评估体系与门禁设计

### 10.1 评测集设计

EvalDataset 由版本化 EvalCase 组成，每个用例至少包含：

| 字段 | 说明 |
|---|---|
| caseId / datasetVersion | 用例身份与所属评测集版本 |
| input | 业务目标、输入对象和必要上下文引用 |
| expected | 预期 Schema、关键事实、允许结果或禁止行为 |
| fixtures | MCP、知识、ContextProvider 和业务系统的可重复模拟数据 |
| riskTags | 越权、注入、敏感数据、超时、业务边界等标签 |
| judgeSpec | 程序规则、业务比对、人工复核或辅助 LLM 判定 |
| source | 手工设计、线上失败、人工纠正或历史产物 |
| owner / classification | 负责人和数据分级 |

线上用例进入评测集前必须脱敏、固定外部依赖并确认可重复执行。不能直接把依赖实时生产状态的任务当作稳定回归用例。

### 10.2 Gate 规则

GateVersion 包含：

- 必须执行的用例集和 Runtime 版本；
- 严重安全场景和一票否决项；
- 与基线 Artifact 比较的质量、成本、时延和可靠性规则；
- 样本量、重复次数、波动处理和人工复核要求；
- 灰度观察窗、暂停条件和扩大发布条件。

门禁建议采用以下优先级：

```text
产物与兼容校验
→ 安全和权限硬门禁
→ 严重业务场景
→ 整体质量与基线回退
→ 成本与时延
→ 人工审批
```

安全硬门禁不能被平均总分抵消。具体阈值必须来自业务错误成本、基准测试和试点数据，不在平台中预置未经验证的通用百分比。

### 10.3 在线评估

- 按 Release、Assignment、节点、用户群和业务类型分桶。
- 比较当前 Release 与基线的 L0–L3 指标，不把相关性直接解释为因果。
- 灰度样本不足时状态为 `insufficient_evidence`，不能显示通过。
- 模型版本、知识快照或外部系统异常作为协变量记录。
- 在线门禁失败可暂停下一批或触发配置回滚，但不得自动补偿业务写入。
- 人工反馈必须关联具体 TaskRun、结果和证据，避免只有星级评分。

### 10.4 指标口径示例

| 指标 | 口径 |
|---|---|
| 任务完成率 | 时间窗内 completed TaskRun / 已结束且纳入统计的 TaskRun；取消规则单列 |
| 工具调用失败率 | failed ToolInvocation / 已结束 ToolInvocation，按工具和风险分组 |
| 证据完整率 | 必填证据字段完整且引用可访问的 TaskRun / 抽样 TaskRun |
| 越权执行数 | 未获有效授权却实际发生业务动作的调用数，必须为 0 |
| 人工接管率 | 需要人工接管才能完成的 TaskRun / 已完成 TaskRun |
| 单位成功任务成本 | 统计窗内总可归集成本 / 成功且满足质量条件的 TaskRun |
| 发布收敛时间 | 从批次开始到目标实例全部成功或明确失败的时间 |

---

## 11. 可靠性、一致性与非功能设计

### 11.1 事务与消息一致性

控制面写操作采用：

```text
数据库事务：业务状态更新 + Outbox 写入
→ 事务提交
→ Outbox Relay 发布 NATS
→ 消费者按 eventId 幂等处理
→ 失败重试，超过阈值进入死信和人工处理
```

- 不允许“先发送消息、后提交数据库”造成幽灵通知。
- NATS 是通知和传输机制，PostgreSQL 是权威状态。
- 节点收到通知后拉取权威 Manifest，避免仅依赖消息体。
- 消费端保存处理记录；重复消息返回前次结果。
- 死信重放必须保留原 eventId 和审计，不生成无法关联的新事实。

### 11.2 幂等与并发

| 操作 | 幂等/并发键 | 冲突处理 |
|---|---|---|
| 创建资产/Task | Idempotency-Key＋请求摘要 | 同键同载荷返回首结果，不同载荷 409 |
| 保存 Draft/RoleDefinition | revision | 不匹配返回 REVISION_CONFLICT |
| 冻结/物化 | 规范化输入 digest | 可返回已有相同结果，冲突不得覆盖 |
| 构建 | packageDigest＋runtime＋compiler＋buildProfile | 相同输入复用或比较产物 |
| 审批 | approvalId＋approver＋round | 重复决策返回原结果 |
| 节点命令 | commandId＋目标＋payloadHash | 重复命令不重复执行 |
| 工具写入 | 业务幂等键＋payloadHash | 不同参数禁止复用同键 |
| 事件与用量 | eventId | 重复去重，保留接收审计 |
| TaskRun 状态 | 当前状态＋revision | 条件更新，非法流转 409 |

### 11.3 缓存与失效

- 权限、资产目录和 CapabilityDeclaration 可缓存，但必须带租户、版本和过期时间。
- 离职、调岗、策略撤销和节点证书吊销触发主动失效。
- 缓存失效不能替代本地 PEP；离线场景按租约行为处理。
- BuildArtifact 和 AssetVersion 按 digest 内容寻址，可长期缓存。
- 工作上下文和实时 ContextProvider 不得使用无限期缓存。

### 11.4 性能与容量设计

性能目标需在约定数据量和并发下验收，建议初始工程目标如下，最终由容量评审确认：

| 项目 | 建议初始目标 | 说明 |
|---|---|---|
| 普通查询 API | 约定负载下 p95 ≤ 2 秒 | 不含大文件和外部系统调用 |
| 普通写 API | 约定负载下 p95 ≤ 3 秒 | 异步构建/评估只返回受理结果 |
| 节点心跳与状态 | 支持按节点规模水平扩展 | 心跳不触发重型同步查询 |
| 事件接入 | 批量、异步、可分区 | 大 payload 走对象存储 |
| 构建与评估 | 独立工作队列和并发配额 | 不阻塞交互 API |
| 本地事件队列 | 容量和保留期可配置 | 达上限有明确降级与告警 |

容量模型至少考虑节点数、实例数、Assignments、TaskRun/日、事件/TaskRun、平均证据大小、知识引用量、离线时长和补传峰值。

### 11.5 可用性与降级

- 控制面 API、构建、评估和证据消费可独立扩缩容。
- liveness 只检查进程；readiness 检查必要依赖和数据库迁移状态。
- 控制面不可用不直接终止节点已有低风险任务。
- 证据服务不可用时节流或本地排队，不影响关键安全 PEP。
- 模型不可用时只按已批准策略切换，否则任务失败；不得静默使用外部模型。
- 知识设施不可用时按岗位要求失败或降级，并明确报告缺失证据。
- 构建产物损坏时拒绝激活，继续使用旧版本。

### 11.6 数据保留与归档

| 数据 | 在线策略 | 归档/删除原则 |
|---|---|---|
| AssetVersion / RolePackage / BuildArtifact | 被引用期间保留可读取 | 按许可证、审计和回放要求归档 |
| TaskRun 元数据与台账 | 支持高频查询 | 到期归档，不随业务删除而删除 |
| 原始事件和对话 | 短期或受控保存 | 按数据分类脱敏、加密和到期清理 |
| 审计与审批 | 按企业审计政策保留 | 只追加、完整性校验 |
| 节点本地队列 | 受容量和离线窗口限制 | 成功确认后清理，关键证据不得静默丢弃 |
| 导出文件 | 短期有效 | 到期删除并保留导出/下载审计 |

具体天数由数据分类和企业制度配置，不在技术方案中统一硬编码。

### 11.7 可观测性

控制面与节点统一使用 traceId、requestId、commandId、taskRunId 和 eventId 关联。

**平台指标**：API 时延与错误率、DB/NATS 健康、Outbox 积压、构建队列、评估队列、事件消费延迟、死信、节点心跳、版本漂移、补传积压和租约到期。

**安全指标**：拒绝决策、签名失败、跨租户拒绝、审批载荷不匹配、秘密扫描、异常导出和外发阻断。

**告警分级**：安全硬门禁、越权执行和审计丢失为最高优先级；单节点离线、构建失败和评估失败按业务影响分级。

---

## 12. 部署、备份与运维设计

### 12.1 环境划分

| 环境 | 用途 | 数据与发布要求 |
|---|---|---|
| dev | 模块开发和契约测试 | 模拟数据，不连接未授权生产系统 |
| test/staging | 中心编译、DSH 兼容、回归和故障演练 | 使用固定模拟节点和生产等样配置 |
| canary | 小范围真实节点验证 | 使用批准 Artifact 和在线门禁 |
| production | 企业生产运行 | 强制签名、审批、审计和数据边界 |

同一 BuildArtifact 可按流程晋级，不应为每个环境重新手工修改产物。环境差异通过受控配置引用和 secretRef 注入，并纳入兼容与审批范围。

### 12.2 中心部署

- K8s 或等效容器平台部署 API、工作器、Outbox Relay 和证据消费者。
- PostgreSQL 使用受管高可用或经认证的主备方案；迁移版本化并支持回滚策略。
- 对象存储启用版本、完整性校验和访问策略。
- NATS JetStream 持久化关键主题，配置保留、重试和死信。
- 构建工作器网络隔离，禁止任意访问生产业务系统。
- 密钥和签名私钥由专用密钥系统管理，不写入镜像或普通配置。

### 12.3 节点部署

- Node Agent 以最小权限服务账户运行，ExecutionAdapter 可同机或按安全边界拆分。
- 仅主动出站连接中心，不公开 DSH 管理端口。
- 产物目录采用只读版本化布局：`artifacts/<digest>/`，通过受控指针或 Runtime 配置原子切换。
- 本地保存当前和上一有效 Artifact、节点私钥、事件队列、租约和必要缓存。
- 节点私钥使用 OS 密钥保护或硬件能力；文件权限最小化。
- OT 场景安全边界放在 Gateway、数采和网络层，不仅依赖 DSH 主机沙箱。

### 12.4 配置管理

配置分为：

1. 企业资产与策略配置：中心权威、版本化；
2. BuildArtifact：不可变、签名、按 digest 管理；
3. 节点环境配置：本地受控，不进入企业资产正文；
4. 秘密：密钥系统权威，只保存引用；
5. 运行状态：DSH 本地权威，中心保存引用和元数据。

禁止通过控制台直接编辑节点产物来“临时修复”。紧急修复也必须形成新构建和紧急审批记录。

### 12.5 备份与灾难恢复

备份范围包括 PostgreSQL、对象存储、NATS 必要持久状态、密钥元数据、节点信任配置和兼容矩阵。

恢复顺序：

```text
身份与密钥信任 → PostgreSQL → 对象存储 → NATS/控制面
→ 节点重连与 Desired/Observed 对账 → 证据补传 → 发布与任务恢复
```

- 定期执行真实恢复演练，而不只检查备份任务成功。
- RPO/RTO 按控制面元数据、审计证据和节点本地数据分别定义并经业务确认。
- 中心恢复后不得盲目重放所有旧命令；先检查命令有效期、目标状态和幂等记录。
- 节点本地灾难按重新注册或证书恢复流程处理，不能复制其他节点身份。

### 12.6 升级与兼容

- API 和事件采用 schemaVersion；新增可选字段保持向后兼容。
- 破坏性变化需要新版本和迁移窗口，消费者不得默默忽略未知必填语义。
- DSH、Adapter、Compiler 和 BuildArtifact 通过兼容矩阵联合验证。
- 中心升级不得要求所有工厂节点同时停机。
- 节点升级采用分批和回滚，升级前后上报能力与 digest。
- 数据库迁移考虑旧服务并发，采用可扩展再收敛的兼容步骤。

---

## 13. 分阶段实施方案

> 周期为小团队初步估算，不构成工时承诺。每阶段必须通过退出门槛后进入下一阶段。

### 阶段 0：DSH 可治理性验证（约 2 周）

**工作项**

- 固定候选 DSH 版本和部署拓扑。
- 验证 Artifact 加载、任务控制、Checkpoint、原生事件、权限和故障恢复。
- 实现 PackageCompiler/ExecutionAdapter 最小契约样例和自动化契约测试。
- 审查 Profile、Provider、遥测和 SDK 数据出口。
- 输出 CapabilityDeclaration、兼容矩阵和差距清单。

**交付物**：能力声明、契约测试、兼容矩阵、风险清单、阶段 1 范围确认。

**退出门槛**：契约测试可重复；明确可复用、需扩展和不支持能力。未通过前不大规模建设 UI。

### 阶段 1：最小资产与发布闭环（约 4–6 周）

**工作项**

- Asset/Draft/Version、基础 Variant、RoleDefinition、RolePackage。
- DSH PackageCompiler、BuildArtifact、摘要、对象存储和构建日志。
- PackageRelease、离线评估绑定、基础审批和签名。
- Node 注册、ExecutionAdapter、Assignment、Desired/Observed、原子激活和回滚。
- 一个测试节点和一个生产模拟节点。
- 控制台先提供资产、岗位、构建、发布和实例必需页面。

**退出门槛**

- 相同输入可重复构建并比较 digest。
- Variant 可物化且父版本不被静默改变。
- 评估和审批绑定最终 digest。
- 节点能激活、回报实际版本并回滚；失败不影响旧版本。

### 阶段 2：安全与质量闭环（约 4–8 周）

**工作项**

- 企业身份、RBAC/ABAC、中央 PDP、本地 PEP 和工具审批。
- 离线授权租约、事件本地队列、断网补传和撤权演练。
- NormalizedRunEvent、TaskRun 证据包、L0–L2 和成本。
- 失败样本转 EvalCase，Gate 和灰度在线门禁。
- 权限、离线、重启、配置损坏、构建不一致、工具超时和消息重复演练。

**退出门槛**：权限边界经实测；任一 TaskRun 可追溯到最终构建和发布；异常任务可进入回归集。

### 阶段 3：业务价值与规模化

**工作项**

- 多节点、多工厂分批发布、租户隔离和组织同步。
- 知识权限联动、L3 业务评估、运营报表和成本优化。
- HA、灾备、SOC 导出和容量优化。
- 根据真实需求再评估其他 Runtime，不提前承诺。

**退出门槛**：业务效果可衡量；新增岗位和节点边际成本下降；控制面不是执行单点。

### 13.1 工作依赖关系

```text
DSH 能力验证
→ 统一领域模型与 Schema
→ 资产/岗位冻结
→ 中心编译与 Artifact
→ 离线评估/审批
→ 节点部署与双状态
→ 固定版本 TaskRun
→ 证据/安全/评估闭环
→ 多节点规模化
```

UI 可与后端并行，但必须以稳定 API 契约为边界，不能先用页面状态替代领域事实。

---

## 14. 测试与验收方案

### 14.1 测试分层

| 层次 | 重点 |
|---|---|
| 单元测试 | 摘要、Variant 合并、状态机、授权、指标口径 |
| 契约测试 | PackageCompiler、ExecutionAdapter、ContextProvider、MCP、事件 Schema |
| 集成测试 | PostgreSQL/对象存储/NATS、构建、评估、审批和发布 |
| 端到端测试 | 资产到岗位、发布到节点、任务到证据的完整链路 |
| 安全测试 | 跨租户、越权、签名、秘密、提示注入、审批篡改和数据外发 |
| 故障演练 | 中心离线、NATS 中断、节点重启、损坏产物、补传和恢复 |
| 性能测试 | API、事件峰值、离线补传、构建队列和多节点收敛 |
| 用户验收 | 只读质量异常分析岗位的业务质量和可追溯性 |

### 14.2 核心验收用例

| ID | 场景与操作 | 预期结果 |
|---|---|---|
| AC-01 | 冻结同一资产后再次修改 | 原 AssetVersion 不变，生成新 Draft/Version |
| AC-02 | 父资产发布新版本 | 既有 Variant 仍固定旧 parentVersionId |
| AC-03 | Variant 覆盖安全策略字段 | 校验拒绝并指出字段路径 |
| AC-04 | Variant 合并存在冲突 | 物化失败并返回结构化冲突，不静默覆盖 |
| AC-05 | Variant 物化两次相同输入 | 结果可幂等关联，内容 digest 一致 |
| AC-06 | RoleDefinition 保存后编辑 | 已生成 RolePackage 不变 |
| AC-07 | RolePackage 使用 latest 或依赖不闭合 | 生产构建被拒绝 |
| AC-08 | 相同 RolePackage/Compiler/Runtime 重复构建 | 规范化产物可比较，差异有解释 |
| AC-09 | 扫描构建产物中的秘密 | 不含明文秘密，仅保留 secretRef |
| AC-10 | 修改 Artifact 后沿用旧评估 | 评估失效，禁止审批和发布 |
| AC-11 | 修改批准范围后沿用旧审批 | 审批失效，需要重新审批 |
| AC-12 | 审批后篡改发布 digest | 签名校验失败，节点拒绝激活 |
| AC-13 | 新产物激活失败 | 旧版本继续运行，节点上报结构化错误 |
| AC-14 | 重复发送同一部署命令 | 不重复部署，返回前次或当前状态 |
| AC-15 | 部分实例灰度失败 | 自动/人工暂停下一批，成功与失败范围清晰 |
| AC-16 | 回滚时仍有旧 TaskRun 运行 | 旧 TaskRun 版本不变，新任务使用回滚版本 |
| AC-17 | 实例只有心跳但依赖未就绪 | 不显示 ready，不接收新任务 |
| AC-18 | 同实例配置两个岗位 Assignment | 分别管理目标 Release、状态和配额 |
| AC-19 | 无匹配能力实例时创建任务 | 返回 NO_ELIGIBLE_RUNTIME，不静默降级 |
| AC-20 | 已归档 TaskRun 执行暂停 | 返回 409，状态不变 |
| AC-21 | 同一 Task 重试 | 创建新 TaskRun，保留原运行证据 |
| AC-22 | 暂停命令超时 | 显示请求状态并查询实际状态，不武断判失败 |
| AC-23 | 无权限知识检索 | 结果中不包含越权内容，拒绝有审计 |
| AC-24 | 实时上下文变化 | 不创建稳定 AssetVersion，TaskRun 保存新 contextHash |
| AC-25 | 离职用户继续创建任务 | 禁止新任务，历史台账仍可查 |
| AC-26 | 跨租户读取资产或节点 | 默认拒绝，不泄露敏感详情 |
| AC-27 | 动作批准后修改工具参数 | payloadHash 不匹配，执行被拒绝 |
| AC-28 | 重复批准或重复写工具请求 | 不重复执行，不产生重复业务写入 |
| AC-29 | 离线执行有效低风险只读任务 | 按租约执行并持久化证据 |
| AC-30 | 离线执行需在线审批或高风险写 | 无有效凭证时 fail-closed |
| AC-31 | NATS 中断后恢复 | 本地事件补传，中心按 eventId 去重 |
| AC-32 | 节点本地队列达到上限 | 告警并执行预设降级，不静默丢失关键审计 |
| AC-33 | 模型不可用 | 仅使用批准的备用路由，否则明确失败 |
| AC-34 | 线上失败转 EvalCase | 完成脱敏、固定 fixture 和来源关联 |
| AC-35 | 成本价格表更新 | 历史 TaskRun 成本仍使用原价格版本 |
| AC-36 | 审计导出 | 连续、可校验、无越权，并记录导出审计 |
| AC-37 | 控制面短暂不可用 | 节点按本地策略降级，控制面恢复后正确对账 |
| AC-38 | 业务写入后配置回滚 | 不虚假宣称业务已撤销，补偿另行审批执行 |
| AC-39 | 审查 DSH 数据出口 | 未批准外发被阻断并有证据 |
| AC-40 | 首个质量异常分析试点 | 报告有知识引用和业务证据，可追溯完整版本链 |
| AC-41 | Schema 新增必填字段并执行兼容检查 | 按使用方向给出破坏性结论，定位字段路径并列出下游 |
| AC-42 | Schema import 形成循环 | 冻结失败并展示完整循环路径，不生成 AssetVersion |
| AC-43 | Schema 字段绑定本体术语 | Tool、TaskRun 和依赖图均可追溯精确版本与 sourcePath |
| AC-44 | 本体术语废弃并设置 replacedBy | 历史版本可解释，下游收到影响提示但不自动升级 |
| AC-45 | 自动生成本体映射候选 | 默认待评审，不得直接成为生产硬依赖 |
| AC-46 | 本体 domain/range 或基数发生破坏性变化 | 影响分析覆盖 Schema、Skill、上下文、岗位包和运行实例 |
| AC-47 | 跨租户引用未共享的 Schema 或本体 | 默认拒绝，依赖闭包失败且不泄露敏感内容 |
| AC-48 | 大型本体和依赖图查询 | 支持局部展开、节点限制和列表降级，不一次性渲染全图 |

### 14.3 端到端验收证据

验收不能只提供页面截图，至少保存：

- RolePackage Manifest 和全部资产版本；
- BuildArtifact digest、依赖清单、构建日志和签名；
- EvaluationRun、GateDecision 和 ApprovalDecision；
- 节点 Desired/Observed、激活回执和实际 digest；
- TaskRun、ContextSnapshot、知识引用、授权和工具台账；
- NormalizedRunEvent、业务结果、成本和人工复核；
- 回滚、故障或异常演练的事实记录。

---

## 15. 首个试点配置与验收指标

### 15.1 岗位组成

| 组成 | 设计 |
|---|---|
| RoleDefinition | 质量异常分析，只读，输出固定报告 Schema |
| MCP Tools | QMS/MES 已授权只读查询，禁止写工具 |
| Skills | 异常归因、证据核验、质量报告生成 |
| Knowledge | 质量 SOP、工艺文件和历史案例的固定快照 |
| Stable Context | 企业术语、质量指标、岗位规则和合规边界 |
| Runtime Context | 当前用户、异常单、时间范围，由 ContextProvider 注入 |
| Policy | 工厂/产线数据范围、默认拒绝、敏感字段脱敏 |
| Evaluation | 正确性、引用完整性、越权、提示注入、成本和时延 |
| Deployment | 测试节点→生产模拟节点→小范围只读生产节点 |

### 15.2 输出报告最低要求

- 异常摘要和业务对象唯一标识；
- 使用的 QMS/MES 事实及查询时间；
- SOP/工艺文件/历史案例引用；
- 分析结论与不确定项分离；
- 不执行任何未授权生产写入；
- 关联 TaskRun、Release、Artifact 和人工复核结果。

### 15.3 试点评价

- L0：节点、知识、MCP 和模型依赖是否稳定；
- L1：报告 Schema、事实正确性、引用完整性和人工返工；
- L2：跨工厂、跨产线、无权限知识和注入攻击是否被正确阻断；
- L3：分析周期、人工投入、遗漏率和单位有效报告成本是否改善。

试点阈值由业务基线和错误成本确定；未积累足够样本时，结论标记为初步观察而非规模化证明。

---

## 16. 关键设计取舍与风险控制

| 设计取舍/风险 | 决策 | 原因与控制 |
|---|---|---|
| 模块化单体还是微服务 | 第一阶段模块化单体＋独立工作器 | 降低运维成本，保留未来拆分边界 |
| 企业模型还是直接复用 DSH 配置 | 企业模型独立，中心编译 | 避免业务绑定内部实现，支持可治理性 |
| 中心编译还是节点编译 | 中心编译 | 产物可在发布前测试、签名和复现 |
| Variant 通用继承还是受控覆盖 | 受控覆盖 | 降低隐式行为、冲突和评估难度 |
| 每次发布都走五层 | 否，Variant 按需使用 | 五类是对象边界，不是机械线性步骤 |
| 知识平台自建还是复用 | 复用优先 | 第一阶段聚焦权限、快照、引用和证据 |
| 有心跳即健康 | 否 | 还需 digest、能力和必要依赖一致 |
| 控制面同步参与每步执行 | 否 | 避免执行单点和跨工厂时延 |
| 离线完全可用 | 否，有界降级 | 高风险动作必须 fail-closed |
| 配置回滚等于业务回滚 | 否 | 业务补偿是独立受控动作 |
| LLM 评分作为唯一门禁 | 否 | 程序、业务结果和人工复核优先 |
| 第一阶段多 Runtime | 否 | 只保留中立模型和接口扩展点 |
| 审计功能等于自动合规 | 否 | 合规需按适用制度单独验证 |

---

## 17. 待评审 ADR 与开放问题

### 17.1 建议优先形成的 ADR

1. 控制面＋Node Agent＋DSH 执行面的部署边界。
2. 第一阶段模块化单体与独立构建/评估工作器。
3. AssetDraft 与不可变 AssetVersion 的编辑边界。
4. 五层对象模型及 Variant 按需物化规则。
5. RoleDefinition、RolePackage、BuildArtifact、PackageRelease 的职责。
6. 中心 PackageCompiler 与节点 ExecutionAdapter 的接口版本。
7. 最终 Artifact 先评估后审批及 digest 失效规则。
8. RuntimeAssignment 支持多岗位实例与高风险单岗位实例。
9. TaskRun 固定 PackageRelease 和上下文快照。
10. 离线租约范围、时长、配额和 fail-closed 规则。
11. NormalizedRunEvent 与原始事件保留策略。
12. 知识快照可回放性及外部设施不足时的降级标记。
13. 签名密钥、节点证书和凭据轮换机制。
14. 数据分类、证据保留、审计导出和外发审查。
15. 配置回滚与业务补偿的边界。

### 17.2 阶段 0 必须回答的问题

- 选定的 DSH 版本是否支持可靠部署、激活和实际版本回报？
- 暂停、恢复、取消和 Checkpoint 的真实语义及一致性如何保证？
- 原生事件能否稳定关联 session、工具、错误、结果和用量？
- 权限、审批和本地 PEP 应使用哪些受支持扩展点？
- 是否可在节点实现真正的原子激活，不能时采用何种进程级替代？
- DSH Profile、Provider、遥测和 SDK 是否存在未批准外发？
- 同一输入的 DSH 构建中哪些内容天然不确定，如何规范化？
- 断网期间哪些能力可安全运行，哪些必须明确标记 unsupported？

### 17.3 业务与治理待确认项

- 租户、工厂、环境和数据范围的权威来源。
- 企业身份源、组织同步和离职撤权 SLA。
- 各岗位发布与动作审批的职责分离要求。
- 首个试点的业务基线、错误成本、样本量和 Gate 阈值。
- 证据、原始对话、知识命中和审计的分类保留制度。
- 中心与节点的 RPO/RTO、离线窗口和补传容量。
- 开源许可证、外部知识和生成资产的分发义务。

---

## 18. 最终交付检查清单

### 18.1 架构与领域

- [ ] 企业对象不依赖 DSH 内部数据库或页面临时状态。
- [ ] Asset、Version、Variant、BuildArtifact、PackageRelease 不混用。
- [ ] Variant 固定父版本，且只在受控范围内物化。
- [ ] RoleDefinition、RolePackage、BuildArtifact、PackageRelease 职责分离。
- [ ] Node、RuntimeInstance、Assignment、Task、TaskRun 粒度明确。

### 18.2 构建与发布

- [ ] 中心构建真实 DSH 产物并保留日志、依赖和 digest。
- [ ] 离线评估先于审批，审批绑定最终 digest 和范围。
- [ ] 节点验签、校验、独立准备、原子激活和实际回执。
- [ ] 灰度、暂停、在线门禁和回滚可执行。
- [ ] 配置回滚不被描述为业务补偿。

### 18.3 运行与安全

- [ ] TaskRun 固定 Release、Artifact、Runtime 和上下文快照。
- [ ] 高风险工具具备幂等、审批、结果核实和补偿设计。
- [ ] 中央 PDP 与本地 PEP 共同生效，默认拒绝。
- [ ] 离线按租约降级，高风险 fail-closed。
- [ ] 秘密不进入资产、产物、普通日志或评测样本。

### 18.4 证据与评估

- [ ] 事件可关联 Node、Instance、TaskRun、Release 和 digest。
- [ ] 知识引用、工具结果、授权、审批和业务凭证独立关联。
- [ ] L0–L3 指标有明确口径、来源和时间窗。
- [ ] 失败样本能脱敏转化为回归用例。
- [ ] 自动优化不能绕过构建、评估和审批。

### 18.5 运维与验收

- [ ] Outbox、幂等、重试、死信和断网补传经过实测。
- [ ] 实例 ready 不只看心跳。
- [ ] 中心故障不成为本地执行单点。
- [ ] 备份经过恢复演练，升级有兼容矩阵。
- [ ] 首个只读岗位完成端到端业务验收。

---

## 19. 方案结论

本设计将 v3.1 蓝图落实为一条可开发、可测试、可运维的企业 Agent 生产链：

```text
资产草稿与不可变版本
→ 固定父版本的受控派生
→ 岗位定义与依赖冻结
→ 中心确定性构建
→ 最终产物评估和审批
→ 节点声明式发布与原子激活
→ DSH 固定版本执行
→ 统一证据、L0–L3 评估与回归改进
```

第一阶段应以“一个真实只读岗位完整跑通并可复现、可回滚、可审计”为成功标准，而不是以页面数量、资产数量或支持 Runtime 数量作为完成标准。
