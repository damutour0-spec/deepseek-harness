# EAAGP 二期方向草案 v0.1（DRAFT，待 Human 确认）

- 来源：Human 四份思考（`Asset 设计思考` / `asset推进计思考` / `ASSET与MKT的定位与整体思考` / `Ontology 思考`）
- 基线：一期已完成 E3-7（资产→版本→组合→构建→发布→分配→会话→执行）、C2（Lease）、OBS（会话可观测）、P1（稳定性）；当前 HEAD `8e3f9ec`
- 状态：**草案**。本文件只用于对齐方向，不是设计基线，不代表任何开发授权

## 0. 一句话定位（四份文档的收敛）

> EAAGP 不是又一个 Agent Builder，也不是单纯的 Marketplace：它把企业**知识、业务语义（Ontology）、工具能力、技能与上下文**统一成**可治理、可版本化、可授权、可发布、可追溯的企业数字资产体系**，并通过 RolePackage→BuildArtifact→Release→Assignment→SessionManifest 交付到 Runtime 执行。
>
> 分层职责：**ASSET = 资产生产与治理中心；MKT = 资产/Agent 产品的发现、申请、订阅与分发入口；SEC = 审批与授权治理；RUN/GW = 运行时执行与受控工具访问。**

## 1. 四份思考的共识

1. **ASSET 与 MKT 不合并**：底层资产目录（Asset/Version/Dependency）与上层产品目录（AgentPackage/Listing/Grant）分离，是上下游关系。
2. **两个独立状态机**：Asset 生命周期（DRAFT→VALIDATED→FROZEN→EVALUATED→APPROVED→PUBLISHED→DEPRECATED）与 MKT Listing 生命周期（DRAFT→SUBMITTED→REVIEWED→PUBLISHED→SUSPENDED/WITHDRAWN）互不替代。
3. **统一治理、不统一内容**：统一 Asset/Version/依赖/评估/发布/权限/审计；每类资产保留专业内容结构与专业引擎（Adapter）。
4. **不追求"什么都自研"**：治理层自研、专业引擎集成（Knowledge=RAGFlow 类、Data Catalog=OpenMetadata 类、Gateway=ContextForge/Kong 类、Vault、OTel）。
5. **Ontology 先轻量**：YAML+JSON Schema+PostgreSQL+Compiler+AssetVersion 冻结+Manifest 注入；**M1 不引入图数据库、不做 Studio、不自研语义查询引擎**。
6. **三个"不等于"必须守住**：
   - Published ≠ Assigned ≠ Session Loaded
   - Ontology 注入 ≠ 数据访问授权（仍需 Tool Gateway + PDP/PEP）
   - Knowledge 检索 ≠ 权限（检索前/结果前做授权过滤，不能只在 UI 控）
7. **先冻结对象边界，再并行开发** ASSET 与 MKT，避免各自造 Asset Catalog / Package Registry / Release Registry。

## 2. 现状 vs 目标（代码级差距，2026-11-24 核对）

> **重要修正**：一期在 Asset/MKT 方向已实现大量"Studio"层，二期不是从零建，而是**统一到 V2 资产契约 + 补齐深度能力（编译/校验/依赖/评估/注入/产品化）**。

| 已存在（代码/表） | 缺口（二期） |
|---|---|
| **统一资产底座**：`asset_definition(kind,name,owner,tenant,status)`、`asset_version(immutable,digest,schema JSONB,deps)`、`variant`、`asset_drafts`、`asset_dependencies`、`asset_evaluation_runs`、`asset_audit_event`、`asset_health_snapshots`、`asset_candidates` | AssetType Registry（类型注册/Schema/Evaluator/Adapter 契约）；类型感知依赖解析与影响分析 |
| **类型化细节表**：`ontology_details/terms/relations/imports/mappings/candidate_suggestions`、`knowledge_sources/snapshots/documents/chunks/parser_configs/acl_rules/search_feedback`、`tool_dependencies/connector_bindings/runtime_bindings/test_fixtures`、`schema_details/imports/validations/field_bindings`、`context_provider_definitions/preview_runs/snapshots`、`skill_bundle/trigger_scenarios/regression_fixtures/mutex_rules` | 统一到 V2 元模型（避免与通用 Asset 表重复存储/双写）；**Ontology Compiler + 分层 Validator + sourceDigest/compiledDigest**；Knowledge IndexBuild 与 RAG 引擎边界；Tool Gateway 数据面 |
| **后端 Studio 模块**：`ontology-studio.ts`、`knowledge-studio.ts`、`tool-studio.ts`、`schema-studio.ts`、`context-studio.ts`、`skill-studio.ts`、`connector-studio.ts`、`domain-studios.ts`、`studio-helpers/validation.ts` | 与 Asset 生命周期统一（Studio 数据 → AssetVersion 冻结 → Build/Release/Manifest）；类型化评估器；Manifest Entry 扩展 |
| **MKT 部分**：`market_listing`、`market_listing_revision`、`market/listing*.ts`（listing 审核链）、`market_grant`、`market_org_position_projection`、控制台 `UsageGrantPages` | **AgentPackage / AgentPackageRelease / Application / Subscription 对象与状态机**；Listing↔Release↔Grant↔Assignment 的契约与联动；命名区分 `PackageRelease` vs `AgentPackageRelease` |
| **控制台**：`AssetPages`、`OntologyWorkspace`、`KnowledgeStudio(+Page)`、`ToolStudioPage`、`SchemaStudioPage`、`ContextStudio`、`SkillWorkspace`、`TaskPackageStudio`、`ConnectorStudioPage`、`AIModelingStudio`、`UsageGrantPages`、`RoleReleasePages`、`SessionObservabilityPage` | 收敛为统一 Asset Workbench（六 Tab 详情 + 类型化编辑器 + Overview/Evaluation/Publication）；MKT 消费者 UI（后置） |
| **交付链路**：PackageRelease→Assignment→SessionManifest→loadReport（E3-7 验证） | Ontology/Knowledge/Context 进入 Manifest 与节点 loadReport；ARTIFACT/REFERENCE 交付策略 |

## 3. 二期范围建议（先 P0，再并行 P1）

### P0：对象边界 + Asset Model V2 + Ontology M1（建议一期二期主线）

1. **冻结对象归属契约**（先文档/ADR，后代码）：ASSET / MKT / SEC / RUN / GW 各自拥有的对象与状态机（见 §4）
2. **Asset Model V2**：
   - AssetType Registry（类型定义、Schema、编辑器/评估器/Adapter 注册）
   - 类型化详情表：`ontology_*`、`knowledge_*`、`tool_definition/connector`、`context_*`
   - 类型感知的依赖解析、评估框架（`AssetEvaluator` 接口）、Artifact 闭包
3. **Ontology M1**：YAML Source of Truth → JSON Schema/Semantic Validator → Compiled JSON（sourceDigest+compiledDigest）→ AssetVersion 冻结 → RolePackage 依赖 → BuildArtifact 固定 → SessionManifest `ONTOLOGY` Entry（ARTIFACT 交付）→ 节点报告版本+digest → Agent 读取
4. **验收 Demo（必须端到端）**：人工创建制造 Ontology → 校验失败/成功路径 → 冻结版本 → 组合进 RolePackage → Build → Release/Assignment → Session 注入 → 节点 loadReport 报告 ontology 版本/digest → 真实任务中使用该语义

### P1：Tool / Knowledge / Context 治理骨架 + Gateway PoC（可并行，但依赖 P0 契约）

- Tool Asset/Version/Connector/credentialRef + Policy Binding；Gateway PoC（ContextForge 优先，Kong 备选）只做协议/流量层，授权仍走 PDP/PEP
- Knowledge Source/Base/Version/IndexBuild 治理身份 + RAGFlow Adapter PoC + 检索权限过滤契约
- Context Resolver 最小实现（Task/Role/Session 选择资产，不无差别注入）
- 类型化 UI：Asset Registry + 六 Tab 详情 + 类型编辑器（Ontology YAML 编辑器、Knowledge 配置等）

### P2：MKT 产品层（后端对象先于 UI）

- AgentPackage/AgentPackageRelease/Listing/Application/Subscription/Grant 对象与状态机、SEC 审批联动、交付触发（Assignment）
- 产品目录 UI、申请/订阅流程、Grant 管理；Lineage/Usage/Impact Analysis

> **建议顺序理由**：一期已证明"资产→交付→执行"闭环；二期价值缺口在**资产类型与语义深度**（Ontology/Knowledge/Tool/Context）。MKT 产品层依赖对象边界与资产底座，先做后端契约、UI 后置，避免两套 Catalog/Registry。

## 4. 对象归属（建议基线，待确认）

| 对象 | 归属 | 说明 |
|---|---|---|
| Asset / AssetVersion / AssetDependency / AssetEvaluation / AssetArtifact | ASSET | 统一治理 |
| Ontology / Knowledge / Skill / Tool / Context / Schema / Prompt | ASSET | 类型化资产（专业引擎 Adapter） |
| RoleDefinition | 角色治理（现有模块） | 业务角色需求 |
| RolePackage / BuildArtifact | Composition/Build（现有模块） | 固定依赖闭包 |
| **AgentPackage** | **MKT** | 面向用户的产品身份（非 Asset） |
| **AgentPackageRelease** | **MKT** | 产品可交付版本 |
| **Listing / Application / Subscription / Grant** | **MKT** | 产品化业务对象（Grant 业务归属 MKT，SEC 只给决策） |
| Approval / Policy / PolicyDecision / Revocation | SEC | 审批与授权事实 |
| SessionManifest / RuntimeAssignment / Session / TaskRun / Lease | RUN | 执行快照与运行治理 |
| ToolDefinition（受治理定义） | ASSET | 工具能力定义 |
| Tool Gateway Route/Invocation（数据面） | GW | 协议/流量/凭证执行 |
| Tool Invocation 审计 | GW 采集 + EAAGP 审计模型 | 证据归属 RUN/SEC 消费 |

**命名冲突需决策**：现有 `PackageRelease`（包发布，用于 Assignment）与 MKT 的 `AgentPackageRelease`（产品版本）是不同对象 —— 建议明确区分为 `PackageRelease`（构建交付）与 `AgentPackageRelease`（产品版本）。

## 5. 集成 vs 自研（建议基线）

| 能力 | 建议 | 自研边界 |
|---|---|---|
| Asset Registry / Version / Dependency / Evaluation / Publication | **自研** | 全部（平台核心） |
| Ontology 语言+治理（YAML/JSON Schema/Compiler/Validator） | **自研轻量** | 定义、校验、版本、注入 |
| Ontology 图运行/推理引擎 | **暂缓**（PostgreSQL 先行） | 后续按需求评估 Neo4j/Stardog |
| Knowledge 文档解析/切片/索引/检索 | **集成**（RAGFlow 类） | 知识资产身份/版本/权限/引用 |
| Data Catalog / 元数据 / 血缘 | **集成**（OpenMetadata 类） | Agent 资产映射与授权 |
| Tool Gateway 协议层 | **集成 PoC**（ContextForge 优先；Kong 备选） | PDP/PEP、审批、Tool 定义与审计 |
| Credential 存储 | **集成**（企业 Vault） | SecretRef 与引用治理 |
| Observability | **集成**（OpenTelemetry） | 业务审计模型 |
| MKT 产品对象/流程 | **自研** | 全部 |
| Composition/Build/Release/Assignment/Manifest | **自研** | 全部（一期已具备） |

## 6. 需要 Human 决策的问题（方向级）

1. **二期主线**：A) Asset Center/V2 + Ontology M1 优先（推荐，理由见 §3）；B) MKT 产品层优先；C) 两者并行。→ 影响 Task Order 拆分与顺序
2. **首批资产类型范围**：Ontology + Tool + Knowledge（推荐）还是先只做 Ontology？Schema/Context/Prompt 是否同步？
3. **Ontology M1 交付**：仅 ARTIFACT 注入 + PostgreSQL（推荐）？确认不做图数据库/Studio
4. **集成启动节奏**：P1 就引入 RAGFlow/ContextForge PoC（推荐，需环境与运维成本）？还是全部延后到 P2？
5. **MKT 归属落地**：AgentPackage/Release/Listing/Grant 是否确认归 MKT（与现有 PackageRelease 区分命名）？
6. **交易化范围**：订阅/计费/租户间分发是否属于二期？（建议：二期只做申请/审批/订阅关系，不做计费）
7. **资产级权限**：二期是否实现 AssetPermission（查看/编辑/维护）+ Grant 联动？（建议：实现最小资产权限，深度 ABAC 后置）
8. **验收对齐**：是否以"制造 Ontology 端到端 + 新增资产类型进入 Session 并被真实任务使用"作为二期 P0 验收底线？

## 7. 协作与下一步

1. **Product Designer**：补业务流程（资产生产者/评估者/审批者/产品运营/租户用户）、两套状态机的界面与异常路径、Asset Center + MKT 信息架构与 M0/M1 页面清单
2. **Architect**：补 V2 元模型/类型化表/依赖解析/Manifest 扩展/权限模型契约、与现有代码的兼容与迁移、集成选型评估与风险、ADR 清单
3. **Manager**：合并为《二期方向决策稿 v1.0》→ Human 确认 → 冻结设计基线 → 拆 Task Order（P0 → P1）
4. **原则**：方向未确认前不写生产代码；先契约后实现；每阶段要求端到端 Demo + 证据
