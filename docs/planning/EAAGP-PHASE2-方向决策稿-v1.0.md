# EAAGP 二期方向决策稿 v1.0（FROZEN 设计基线）

- 合并来源：Manager 方向草案 v0.1 + Product Designer 业务与 UI 草案 v0.1 + Architect 技术架构草案 v0.1
- 基线：一期 E3-7/C2/OBS/P1 已交付；HEAD `a6b9728`
- 状态：**FROZEN（Human 2026-11-24 确认）**。本文件为二期设计基线；具体实现需按 Task Order 执行
- Human 确认记录：2026-11-24 对本稿 §8 十条逐条作答（见 §8 固化结果）；补充：验收将结合**实际业务场景**（链接 ERP/MES、实现 Ontology skill、真实任务验证），场景清单由 Human 后续提供

## 0. 决策摘要（固化）

**主线 A：Asset Center V2 + Ontology M1 优先；MKT 冻结对象契约、消费者 UI 后置。**

- 二期不是从零造资产中心：一期已有 `asset_definition/asset_version/draft/dependency/variant` + 六类 Studio（ontology/knowledge/tool/schema/context/skill）+ `market_listing/market_grant` + 控制台 Studio 页面
- 二期主线 = **统一 V2 契约（类型化 + 契约化 + 生命周期）+ 补齐深度能力（编译/校验/依赖闭包/评估/Manifest 注入/产品化）**
- **首批资产类型（Human 定）**：Ontology + Tool + Knowledge + **Skill（同步做）**；Schema/Context/Prompt 后置
- P0：对象边界契约 + Asset Model V2 + Ontology M1（端到端验收）
- P1：Tool 治理骨架 + Knowledge 身份/检索契约 + **RAGFlow / ContextForge PoC（P1 启动）** + Context Resolver + 类型化 UI 收敛
- P2：MKT 产品层（AgentPackage/Release/Application/Subscription）、OpenMetadata/Kong、Lineage/Studio 深化

## 1. 二期目标与边界

### 1.1 目标（可验收）

1. 六类资产（Ontology/Tool/Knowledge/Schema/Context/Skill）在**统一资产契约**下可创建、校验、冻结版本、评估、发布、组合、交付、追溯
2. **Ontology M1 端到端**：YAML→编译→校验→冻结→RolePackage 依赖→Build→Release→Assignment→SessionManifest→节点 loadReport 回报版本/digest→真实任务使用
3. 两套状态机（Asset 生命周期 / MKT Listing 生命周期）边界固定、互不替代
4. 权限四层（AssetPermission/Grant/Approval/PolicyDecision）职责固定，Ontology 注入 ≠ 数据访问授权
5. MKT 产品对象契约冻结（后端对象先行），为后续产品化 UI 打底

### 1.2 不做（二期明确）

- 不引入图数据库/Ontology Studio/语义查询引擎；不自研 RAG/文档解析/向量检索
- 不做计费、跨企业交易、复杂推荐
- 不把 MKT 做成 Asset Center 前端；不让 ASSET 再实现一套 Marketplace
- 不推翻一期资产/交付链路；不做双套 Catalog/Registry
- 不默认向旧节点下发 `ONTOLOGY` Entry（capability gate）

## 2. 里程碑与交付物

### P0（建议 1 个 Task Order，拆 6 卡）

| 卡 | 交付 | 验收要点 |
|---|---|---|
| P0-1 对象边界与契约冻结 | 对象归属表、两套状态机、8 个交接契约（HF-01~08）、ADR | 文档评审通过；与现有表/API 的映射表 |
| P0-2 Asset Model V2 | `asset_type/asset_type_schema/asset_artifact/asset_permission/asset_lifecycle_event`（expand-only）；有界 JSONB 规则 | 迁移可重入；旧数据兼容；无第二套 Catalog |
| P0-3 Ontology 编译/校验 | YAML 六类结构 + JSON Schema + Compiler（sourceDigest/compiledDigest）+ 四层 Validator | 负向用例（引用缺失/类型错误/循环依赖/ToolRef 无效）全部可报错 |
| P0-4 Ontology 冻结到交付 | AssetVersion 冻结、RolePackage 依赖语法、BuildArtifact 固定、Manifest `ONTOLOGY` Entry | 端到端 Demo；loadReport 回报 version/digest/schemaVersion |
| P0-5 节点消费与 gate | 节点读取 Ontology JSON；`ENTRY_TYPES` capability gate（旧节点 v2 兜底，不默认下发） | 旧节点行为不破坏；新节点可真用 |
| P0-6 类型化 UI（M1） | Asset Overview/Registry/Detail 六 Tab/Ontology Editor+Validation/Evaluation/Publication | 每页空/加载/错误/无权限/校验失败/冲突断言通过 |

**P0 验收底线**：制造 Ontology 端到端（正+负向路径）+ 新资产类型进入 Session 并被真实任务使用 + 旧节点不被破坏。

### P1（可并行，依赖 P0 契约）

- Tool 资产/版本/Connector/credentialRef/策略绑定；ContextForge PoC（协议/流量层，授权仍 PDP/PEP）
- Knowledge 身份/版本/IndexBuild 治理契约 + RAGFlow PoC（仅 Knowledge 进 P1 时）
- Context 最小 Resolver（Task/Role/Session 选择性注入，不无差别注入）
- Vault SecretRef 契约 + PoC；OTel 埋点契约
- 类型化 UI 收敛为统一 Asset Workbench；依赖/影响、类型注册、AssetPermission 管理页

### P2

- MKT：AgentPackage/Release/Application/Subscription/Grant 产品层 UI；Listing↔Grant↔Assignment 联动
- OpenMetadata/Kong、Lineage/Usage/Impact、Ontology Studio、Knowledge Workbench 深化

## 3. 对象归属（基线）

| 对象 | 归属 |
|---|---|
| Asset/AssetVersion/Dependency/Evaluation/Artifact/Permission/LifecycleEvent | ASSET |
| Ontology/Knowledge/Skill/Tool/Schema/Context/Prompt（类型化资产） | ASSET |
| RoleDefinition / RolePackage / BuildArtifact | 角色与组合（现有模块） |
| AgentPackage / AgentPackageRelease / Listing / Application / Subscription / **Grant** | MKT |
| Approval / Policy / PolicyDecision / Revocation | SEC |
| SessionManifest / Assignment / Session / TaskRun / Lease | RUN |
| ToolDefinition（受治理定义） | ASSET |
| Gateway Route/Invocation（数据面） | GW |

**命名**：`PackageRelease`（构建交付，现有）与 `AgentPackageRelease`（MKT 产品版本）必须分名；MKT 演进现有 `market_listing/market_grant`，不另起双套。

## 4. 关键架构结论（来自 Architect 草案）

1. **V2 = 统一元数据 + 类型化详情 + 有界 JSONB**；禁止把文档/chunk/图谱塞单 JSONB
2. **Ontology M1**：YAML 为 SoT → Compiler → compiled JSON（交付）；`content_digest=compiledDigest`；M1 不做图 DB/Studio/任意脚本 Rule；Manifest 用 `ONTOLOGY + ARTIFACT`
3. **两个兼容点必须先决**：
   - 现有 Ontology Studio 是 OWL 风格 JSON，与新 YAML 是两套 schema → 建议 `eaagp.ontology.owl/v0` 只读共存、`eaagp.ontology/v1` 新写、不做隐式转换
   - 旧节点 `ENTRY_TYPES` 严格枚举，`ONTOLOGY` 对旧节点是 breaking → **capability gate + 先升级节点**
4. **权限四层**：AssetPermission（资产维护）/Grant（产品使用）/Approval（审批事实）/PolicyDecision（逐次执行）
5. **现状偏差需修**：`session-artifact-content` 字节生成目前只支持 SKILL；`docs/assets/asset.schema.json` kind enum 与代码漂移；代码中无独立 `TaskDefinition` 聚合（M1 走 RolePackage）
6. **集成**：P1 仅 ContextForge PoC + Vault SecretRef 契约/PoC + OTel 契约；RAGFlow 视 Knowledge 排期；OpenMetadata/Kong P2；Adapter 边界不替代 PDP/审计

## 5. 业务与 UI 要点（来自 Product Designer 草案）

- ASSET/MKT 上下游通过 **8 个交接契约（HF-01~08）** 协作；四条边界贯穿 UI：Published≠Assigned≠Loaded、Grant≠数据权限、Ontology 注入≠授权、Asset Publish≠Listing Publish
- M1 六个页面（Asset Overview/Registry/Detail 六 Tab/Ontology Editor+Validation/Evaluation/Publication）；MKT 消费者 UI 不进 M1
- 现有页面可复用：`AssetPages`、`OntologyWorkspace`、`KnowledgeStudio*`、`ToolStudioPage`、`SchemaStudioPage`、`ContextStudio`、`SkillWorkspace`、`UsageGrantPages`、`RoleReleasePages`、`SessionObservabilityPage`
- 生命周期联动建议：资产废弃→Listing 只告警/人工处置；Listing 下架→Grant 只告警/人工处置（安全事件除外）

## 6. 风险与回滚

| 风险 | 对策 |
|---|---|
| 双套 Catalog/Registry | P0-1 先冻结对象归属；V2 复用既有表，迁移 expand-only |
| Ontology 两套 schema 混乱 | OWL v0 只读共存；不做隐式转换 |
| 旧节点破坏 | capability gate；先升级节点再下发 ONTOLOGY |
| 迁移失败 | expand-only + 可重入；回滚=代码回退，表保留 |
| 过度平台化 | M1 不做 Studio/图 DB/RAG 自研；每阶段 Demo 验收 |

## 7. 建议的 Task Order 拆分（确认后执行）

1. `EAAGP-PHASE2-P0`（6 卡）：对象契约 → Asset V2 → Ontology Compiler/Validator → 冻结交付 → 节点 gate → M1 UI
2. `EAAGP-PHASE2-P1`：Tool/Knowledge/Context 治理 + PoC + UI 收敛
3. `EAAGP-PHASE2-P2`：MKT 产品层 + 外部引擎深化

## 8. Human 确认结果（2026-11-24，固化）

| # | 问题 | Human 决定 |
|---|---|---|
| 1 | 二期主线 | **A：Asset V2 + Ontology M1 优先**，MKT 冻契约后置 |
| 2 | 首批资产类型 | **Ontology + Tool + Knowledge**，Schema/Context/Prompt 后置；**Skill 同步做** |
| 3 | Ontology M1 交付 | **确认 ARTIFACT 注入 + PostgreSQL**（不做图数据库/Studio） |
| 4 | 集成节奏 | **P1 就做 RAGFlow / ContextForge PoC** |
| 5 | MKT 归属与命名 | 按建议：AgentPackage/Release/Application/Subscription/Grant 归 MKT；`PackageRelease` 与 `AgentPackageRelease` 分名；演进现有 listing/grant |
| 6 | 交易化范围 | 二期只做**申请/审批/订阅关系**，不做计费 |
| 7 | 资产权限 | 二期实现**最小 AssetPermission + Grant 联动** |
| 8 | P0 验收底线 | 制造 Ontology 端到端 + 新资产类型进入 Session 并被真实任务使用；**结合实际业务场景：链接 ERP/MES、实现 Ontology skill、真实任务验证**（场景清单 Human 后续提供） |
| 9 | 订阅/计费 | 同 #6：不做计费 |
| 10 | MKT 消费者 UI | P1 内部 Listing Workbench；P2 产品目录/申请/订阅 |

**待 Human 补充（不阻塞 P0-1/2 启动）**：实际场景清单 —— 目标 ERP/MES 系统与接口、数据范围、期望的 Ontology 对象/关系/动作、真实任务描述与成功判定。

## 9. 确认后的动作

1. 本稿冻结为 **v1.0 设计基线**（Human 确认记录入档）
2. 拆 `EAAGP-PHASE2-P0` Task Order（Demo/目录/禁止修改/验收命令/证据/回滚）
3. 按 P0-1 → P0-6 顺序开发；每卡 Manager 集成验收 + QA 独立验收
4. P0 完成后评估 P1 排期
