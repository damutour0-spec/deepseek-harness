# EAAGP 二期技术架构草案 v0.1（DRAFT）

- 文档状态：**草案 / proposed**，用于 Phase 2 阶段三技术评审；**不是实施授权**
- 日期：2026-11-24
- 基线：`8e3f9ec`（一期闭环；E3-7、C2、OBS、P1 已完成）
- 输入：Human 四份思考（`.tmp/phase2-docs/doc1~doc4`）＋ Manager `EAAGP-PHASE2-方向草案-v0.1.md`
- 方法：**先核对代码事实，再写目标态**；本文件所有“已实现”均附代码/表位置（行号可能漂移，以函数名/语义为准）；“计划”不等于已实现；“不做”显式列出
- 约束：只写设计/契约；不改代码、不 commit、不部署；外部组件仅选型评估，未安装、未实测

## 0. 结论摘要

1. **路线正确，建议按 A（Asset Center V2 + Ontology M1 优先）推进**，MKT 产品层后置；一期已具备“资产→版本→组合→构建→发布→分配→会话→执行”闭环，二期缺口集中在**类型化资产**与**语义深度**，不是重做平台。
2. **Asset Model V2 = 统一元数据 + 类型化详情 + 有界 JSONB**：保留 `asset_definition/asset_version` 作为身份与不可变版本；**一期已有多类类型化细节表（Ontology/Knowledge/Tool/Schema/Context/Skill，见 §1.3）**，V2 是在其上补“版本快照桥接 + 类型注册 + 编译契约”，不是另造第二套；新增 `asset_type/asset_type_schema/asset_artifact/asset_permission/asset_lifecycle_event`；禁止把整份文档/图谱塞进单个 `content` JSONB。
3. **Ontology M1 采用声明式 YAML + 编译产物（JSON）+ PostgreSQL**：六类结构（Domain/ObjectType/Property/Relation/Action/Rule）；`sourceDigest` 与 `compiledDigest` 分离；通过 `SessionManifest` 的 **`ONTOLOGY` + `ARTIFACT`** 交付；节点 `loadReport` 回报版本/digest；M1 **不**引入图数据库、Studio、语义查询引擎。
4. **两个兼容性关键点必须先决**：① 现有 Ontology Studio 是 OWL 风格的 JSON 草稿，和新 M1 声明式 YAML 是**两种 schema version**，不能互相改写；② 旧节点会拒绝未知 Manifest entry，`ONTOLOGY` 必须走**能力协商/版本门禁**，不能直接默认下发。
5. **权限四层不能混**：AssetPermission（ASSET，资产维护）、Grant（MKT，产品使用关系）、Approval（SEC，一次性审批事实）、PolicyDecision（SEC，逐次访问/工具调用）；Ontology 注入 ≠ 数据访问授权。
6. **集成建议 P1 只启动 ContextForge PoC + Vault SecretRef 契约 + OpenTelemetry 埋点契约**；RAGFlow 在 Knowledge 进入 P1 时启动 PoC；OpenMetadata、Kong 放 P2。自研边界始终是“资产治理 + 授权 + 交付”，不重造解析/索引/网关/密钥/遥测引擎。

---

## 1. 现状基线（代码事实）

### 1.1 已实现（可复用底座）

| 能力 | 现状（代码/表） | 标签 |
|---|---|---|
| 资产身份 | `asset_definition(id,kind,name,owner,tenant_id,current_version,status)`（`migration-v31.sql` L5–17） | ✅ 已实现 |
| 不可变版本 | `asset_version(id,asset_id,version,content_digest,schema,deps,acl,eval_status,source,draft_id,variant*)`，`UNIQUE(asset_id,version)`（`migration-v31.sql` L20–32；`asset-production.ts` `freezeAssetVersion`） | ✅ 已实现 |
| 草稿与冻结 | `asset_drafts(content JSONB,name,...)`；`POST /assets/:id/drafts/:draftId/freeze`；冻结时校验精确版本、跨租户、deprecated、环（`freezeAssetVersion` L56–108） | ✅ 已实现 |
| 依赖图 | `asset_dependencies(source_version_id,target_version_id,relation_type,source_path,required,compatibility_policy,review_status,digest)`（`migration-v31-detailed.sql`） | ✅ 已实现（类型无关） |
| 变体 | `variant(parent_version_id,overlay,merge_rules,applicable_scope)`；`POST /variants/:id/materialize` | ✅ 已实现 |
| 组合 | `role_package.assets/policies/runtime_requirements`；`role_package_assets(role_package_id,asset_version_id,usage_type)`；usage_type 当前仅 `tools/skills/knowledge/contexts` | ✅ 已实现（类型集合有限） |
| 构建 | `build_artifact(dependency_manifest,content_digest,compiler_version,runtime_version)`；`compileDshPackage` 生成 DSH preset（`compiler.ts` L45–111） | ✅ 已实现（DSH 为主） |
| 发布/分配 | `package_release`、`runtime_assignments`、`release_manifest`、Ed25519 两级摘要签名（`asset-production.ts` `issueReleaseManifest`） | ✅ 已实现 |
| 评估 | `asset_evaluation_runs(checks,status,...)`；`runAssetEvaluation`（内容摘要、依赖闭包、schema 内容、Studio 专项、固定回归）；`runArtifactEvaluation`（可复现构建等） | ✅ 已实现（框架有，类型 Evaluator 未注册化） |
| 影响分析 | `GET /api/v1/assets/:id/impact`：沿 `asset_dependencies` 反向 BFS（≤6 跳），返回受影响版本、RolePackage、BuildArtifact、Release、Assignment（`asset-production.ts` `impact` L418–450） | ✅ 已实现（最小版） |
| 会话交付 | `SessionManifest` `ENTRY_TYPES`：ROLE/SKILL/TOOL/KB/POLICY/MODEL/MEMORY/RUNTIME；`DELIVERY_BY_TYPE`（SKILL→ARTIFACT，TOOL→GATEWAY/CONNECTOR/CONFIG 等）（`delivery/session-manifest.ts` L109–130；`node-agent/session-protocol.mjs` L19–30） | ✅ 已实现 |
| 节点装载 | 节点装载器对任意 `delivery=ARTIFACT` 条目走通用 artifact fetch/写盘/摘要校验；`ready-evidence.ts` 校验 loaded 条目 version/digest | ✅ 已实现（通用路径已存在） |
| ARTIFACT 内容 | `GET /api/v1/market/sessions/:sessionId/entries/:entryRef/content`；**当前字节生成硬编码 SKILL payload**（`session-artifact-content.ts` L132–135/L220–259） | ⚠️ 仅 SKILL |
| 类型化 Studio / 细节表 | **已存在**（见 §1.3）：Ontology（`ontology_details/terms/relations/imports/mappings/mapping_reviews/candidate_suggestions` + `modeling_sessions`/OWL 草稿）；Knowledge（`knowledge_sources/snapshots/documents/chunks/parser_configs/acl_rules/search_runs/search_feedback`、`knowledge_studio_snapshots`）；Tool（`tool_dependencies`、`tool_connector_bindings`、`tool_runtime_bindings`、`tool_test_fixtures`、`connector*`）；Schema（`schema_details/imports/validations/schema_field_bindings`）；Context（`context_provider_definitions/preview_runs/snapshots`）；Skill（`skill_bundle/trigger_scenarios/regression_fixtures/mutex_rules`） | ◐ **已实现但多为 draft/当前态/辅助表**；未统一绑定 AssetVersion 冻结，Studio 与 Freeze/Build/Manifest 尚未闭环 |
| MKT（一期） | `market_listing/market_listing_revision/market_grant/market_session`；Listing 状态 DRAFT/IN_REVIEW/PUBLISHED/REJECTED/UNLISTED；Grant 引用 listing/revision/role_package/release | ◐ 有 Listing/Grant，**无 AgentPackage/Application/Subscription** |
| 安全 | PDP `evaluateDecision` + Principal/Policy/Decision 模型（`pdp.ts`）；PEP shadow/enforce 按路由（`pep.ts`）；`authorization_decisions`、`policy_versions/policy`、`approval/approvals/approval_decisions` | ✅ 已实现（资产级权限未落地） |

### 1.2 关键缺口（二期要解决的）

| 缺口 | 现状 | 二期目标 | 标签 |
|---|---|---|---|
| AssetType Registry | `kind` 自由文本；`docs/assets/asset.schema.json` 的 enum 与代码实际 kind 已漂移（tool/skill/ontology/knowledge/schema/mapping/sourcemodel） | 注册表 + 类型 schema 版本 + compiler/evaluator/adapter 注册 | 🧭 计划 |
| 类型化详情 | 细节表已存在（§1.3），但多数按 `draft_id`/`asset_id` 存当前态，不是版本快照；通用 freeze 不读它们 | 版本快照桥接（`ontology_spec` 等）+ freeze adapter；保留现有表做 authoring | 🧭 计划 |
| Ontology 交付 | 无 `ONTOLOGY` Manifest type；artifact 路由只服务 SKILL；无 YAML compiler / sourceDigest / compiledDigest | M1 声明式 Ontology + ARTIFACT 交付 + loadReport | 🧭 计划 |
| 依赖类型语义 | 仅通用边，无按类型的允许关系/兼容策略 | 类型感知依赖 + 闭包规则 | 🧭 计划 |
| 资产权限 | 仅 `asset_version.acl` JSONB，无 `asset_permission` 表/统一强制点 | 最小 AssetPermission（读/编辑/维护/发布） | 🧭 计划 |
| MKT 产品层 | Listing 直接引用 RolePackage/Release，无 AgentPackage/Application/Subscription | AgentPackage/Release/Application/Subscription（可基于现有 Listing 演进） | 🧭 计划 |
| 外部引擎 | `governance/package.json` 仅 casbin/fastify/nats/pg；无 YAML/JSON Schema 库，无 RAGFlow/OpenMetadata/ContextForge/Kong/Vault/OTel 依赖 | 选型 + Adapter 契约，不绑死实现 | 🧭 计划 |

> 结论：二期不是“从零建 Asset Center”，而是把一期已有的**资产/版本/依赖/构建/交付**底座**类型化、契约化、可扩展化**。

### 1.3 现有实现盘点 → V2 目标 → 差距/复用/改造（2026-11-24 补充）

> 本节回应 Manager 补充盘点，作为 §2~§8 的“现状约束”。**原则：已有表/模块优先复用；新增只做“版本快照桥接/类型注册/编译交付”，不并行造第二套资产目录或第二套 Studio。**

#### 1.3.1 统一资产底座：保留 + 扩展（不重建）

| 既有表/模块 | 现状要点 | V2 处理 |
|---|---|---|
| `asset_definition` | 身份、`kind`、owner、tenant、current_version、status | **保留**；加 `asset_type_code`/`labels`（可选）；`kind` 降为兼容别名，不再作为类型 SoT |
| `asset_version` | 不可变内容、`content_digest/schema/deps/acl/source`、draft/variant 溯源 | **保留**；加 `type_schema_version/source_digest/compiled_digest/compiler_version`（§2.4.1）；旧字段不回填/不改写 |
| `variant` | 父版本 + overlay/merge_rules | **保留**；V2 类型详情随父版本快照，不单独复制 |
| `asset_drafts` | draft 内容/name/revision/optimistic lock | **保留**；加 `asset_type_code/schema_version/validation`；作为 Studio 编辑入口 |
| `asset_dependencies` | 精确版本边、relation/path/required/compat/review | **保留为版本图权威**；加 `target_type_code/relation_class/declared_digest`；Studio 的 draft 依赖冻结时必须汇入这里 |
| `asset_evaluation_runs` | 技术评估 checks/status/dataset/gate | **保留**；加 evaluator set/version/binding；评估绑定 digest 复用 |
| `asset_audit_event` | 审计链/序列/actor/resource/outcome/safe_reason_code/request_id | **保留为唯一审计链**；扩展 resource_type/action，不建第二套审计 |
| `asset_health_snapshots` | tool/connector/runtime × config/connectivity/auth/capability/runtime 健康 | **保留**；V2 复用为 Tool/Connector 健康；Ontology/Knowledge M1 不扩 health |
| `asset_candidates` | 从 TaskRun 收集候选资产（sanitize/generalize/review/regression 门禁） | **保留**；可作为 Agent 辅助生成 Ontology/Knowledge 候选的入口，不另造候选管道 |
| `role_package`/`role_package_assets`/`build_artifact`/`package_release`/`release_manifest` | 组合、闭包、构建、签名发布 | **保留**；扩展 `usage_type='ontologies'`、BuildArtifact 闭包含新类型、ReleaseManifest entry 映射 |
| `market_session*`/`market_lease`/`task_run*` | 运行时会话/租约/任务 | **保留**；只加 `ONTOLOGY` 交付，不改 C2 语义 |

#### 1.3.2 类型化细节表：已存在，按“authoring / version snapshot”分层

| 域 | 既有表（代码事实） | 现状语义 | V2 处理（复用/加列/新桥接） |
|---|---|---|---|
| **Ontology** | `ontology_details(asset_id PK, namespace, version, status, revision)`；`ontology_terms(stable_uri, version_uri, label, data_type, replaced_by)`；`ontology_relations(from/to/cardinality)`；`ontology_imports(imported_ontology_id, imported_version)`；`ontology_mappings`/`ontology_mapping_reviews`/`ontology_candidate_suggestions`（`migration-v40-ontology-s5.sql`） | **当前态/authoring**，按 `asset_id`/`ontology_id` 存；`terms` 有术语版本，但表本身不是 AssetVersion 快照 | **保留 authoring**；新增 `ontology_spec` 作为**版本快照**（§2.4.4）；`ontology_imports` 冻结时映射为 `asset_dependencies`（relation_class=`imports`）；`terms/mappings/reviews` M1 不要求，作为 OWL/术语治理能力保留 |
| **Knowledge** | `knowledge_sources`/`knowledge_snapshots`（source/snapshot/digest）；`knowledge_documents`/`knowledge_document_chunks`/`knowledge_parser_configs`/`knowledge_acl_rules`/`knowledge_search_runs`/`knowledge_search_feedback`；`knowledge_studio_snapshots`（`draft_id` scope） | **draft/current 或外部索引快照**；documents/chunks 按 `draft_id`，不是 AssetVersion | **保留**；新增薄桥接 `knowledge_version(asset_version_id, snapshot_id, parser_digest, acl_digest, index_build_ref)`（P1，见 §2.4）；不把文档/chunk 搬进 AssetVersion |
| **Tool** | `tool_dependencies(draft_id, asset_id, version_id, relation_type)`；`tool_connector_bindings`；`tool_runtime_bindings(tool_asset_id, tool_version_id, connector_id, runtime_binding, risk...)`；`tool_test_fixtures`；`connector*`（`migration-p2-tool-dependencies.sql`、`migration-v39-tool-connector-s3.sql`、`migration-v31-studio-backends.sql`） | draft 依赖 + 运行绑定；`tool_runtime_bindings` 已带 `tool_version_id` | **保留**；冻结时把 `tool_dependencies` 汇入 `asset_dependencies`；`tool_runtime_bindings` 作为 Tool 版本执行配置（version-scoped）；`connector` 复用为 external instance |
| **Schema** | `schema_details(asset_id, dialect/version)`；`schema_imports(schema_version_id, imported_version_id)`；`schema_validations`；`schema_field_bindings`（`migration-v44-schema-s4.sql`） | `details` 当前态；`imports/validations/bindings` 已 version-scoped | **保留**；`schema_imports` 与 `asset_dependencies` 双向一致性在冻结时校验；`schema_details` 继续 authoring |
| **Context** | `context_provider_definitions`（全局 provider）；`context_preview_runs`；`context_snapshots(task_run_id)`（`migration-v31-context-studio.sql`/`migration-v31-detailed.sql`） | provider 全局配置；preview/snapshot 运行态 | **保留**；新增 `context_version(asset_version_id, provider_id, config_digest, acl_digest)` 薄桥接（P2）；provider 定义复用，不另造 Context 引擎 |
| **Skill** | `skill_bundle(asset_version_id)`；`skill_trigger_scenarios`/`skill_regression_fixtures`/`skill_mutex_rules` | **已是 AssetVersion-oriented** | **保留**；Skill 是 V2 的现成范式（bundle + version + artifact） |
| **Studio 基础设施** | `studio_validation_runs`/`studio_test_runs`/`studio_review_decisions`（draft scope）；`modeling_sessions`/`domain-studios` OWL 产物 | 校验/测试/评审证据在 draft 层 | **保留**；V2 把 compiler/validator 结果也写入 `asset_evaluation_runs.checks`，Studio 证据继续作为 draft 证据 |

> **关键判断**：这些“类型化细节表”不是 V2 要新建的东西；V2 缺的是 **“draft/current 详情 → AssetVersion 不可变快照”的桥接**，以及 **freeze/Build/Manifest 的读取路径**。因此不复制一套 `*_v2` 资产表。

#### 1.3.3 后端 Studio + 控制台：保留，改“冻结/交付”路径

**后端已存在**（`governance/src/`）：

- `ontology-studio.ts`、`knowledge-studio.ts`、`tool-studio.ts`、`schema-studio.ts`、`context-studio.ts`、`skill-studio.ts`、`connector-studio.ts`，均导出 `registerXxxStudio(app,pool)`；
- `domain-studios.ts`（OWL/领域建模）、`studio-helpers.ts`、`studio-validation.ts`（`validateStudioContent` 已支持 tool/skill/ontology/knowledge/mapping/sourcemodel）；
- 路由已包含 draft、validate、test、snapshot/freeze 辅助、review 等能力（以各 `*-studio.ts` 实际注册为准）。

**控制台已存在**（`console/src/`）：`AssetPages`、`OntologyWorkspace`、`KnowledgeStudio(+Page)`、`ToolStudioPage`、`SchemaStudioPage`、`ContextStudio`、`SkillWorkspace`、`TaskPackageStudio`、`ConnectorStudioPage`、`AIModelingStudio`、`UsageGrantPages`、`RoleReleasePages`，以及 `components/studios/*` 的专用 API/store。

**V2 处理**：**不重写 Studio**；增加“类型感知”的冻结/校验/版本对比入口：

- 冻结按钮从“通用 draft freeze”改为调用 `AssetTypeFreezeAdapter`（见 §1.3.4）；
- Ontology 增加“YAML M1 编辑器/导入”与“OWL 旧资产只读/兼容视图”两个入口（按 schema_version 区分，不双写同一资产的两套格式）；
- Asset 详情增加“冻结版本/编译产物/source+compiled digest/类型 schema 版本”；
- Studio 草稿仍可编辑；已冻结版本只读。

#### 1.3.4 Studio 数据如何接入 AssetVersion 冻结 / Build / Release / Manifest

**现状缺口（代码事实）**：

1. 通用 `freezeAssetVersion` 接收调用方传入的 `VersionContent {schema,deps,acl,source}`，**不读取 `ontology_details/terms/...`、`knowledge_documents`、`schema_details` 等类型表**；
2. Studio 的类型表多为 `draft_id`/`asset_id` 当前态；`asset_version.schema` 只存序列化内容，没有“类型详情版本快照”概念；
3. `collectManifestEntries` 的 `USAGE_TYPE_TO_ENTRY` 只有 tools/skills/knowledge/contexts，无 `ontologies`；`SessionManifest` 无 `ONTOLOGY`；
4. `session-artifact-content` 的字节生成只支持 SKILL payload，不能服务 Ontology；
5. BuildArtifact/ReleaseManifest 不会自动包含 Ontology 依赖。

**接入设计（M1 最小闭环）**：

```text
Studio 编辑 (draft/current 类型表)
  └─ POST /assets/:id/drafts/:draftId/freeze
      └─ AssetTypeFreezeAdapter (按 asset_type_code)
          ├─ 读取 draft + 类型详情（draft_id/asset_id），加 draft revision 乐观锁
          ├─ SnapshotBuilder：生成 VersionContent
          │   ├─ schema: 类型描述符（bounded）
          │   ├─ deps: 精确 AssetVersion 依赖（来自 ontology_imports/工具依赖/...）
          │   ├─ acl: 版本 ACL 快照
          │   └─ source: 源文件引用/摘要（YAML/文档 URI）
          ├─ Compiler：validate → compiled JSON（sourceDigest/compiledDigest）
          ├─ freezeAssetVersion（现有事务）：写 asset_version + asset_dependencies
          └─ 写桥接快照：ontology_spec / knowledge_version / tool_spec / context_version
  └─ BuildArtifact：读取冻结版本闭包，dependency_manifest 记录 type/versionId/digest
  └─ ReleaseManifest：entry 映射（ONTOLOGY/KB/TOOL/...）
  └─ SessionManifest：ONTOLOGY entry（ARTIFACT）+ 节点能力门禁
```

**补哪段、是否双写**：

| 段 | 现状 | 补法 | 双写策略 |
|---|---|---|---|
| 类型 → `VersionContent` | 缺 | `SnapshotBuilder` per type；读 draft/类型表 | `shadow`：旧 freeze 仍权威，adapter 生成快照并 diff 记录；`on`：adapter 权威 |
| 编译/校验 | 缺（只有 Studio validation） | `AssetCompiler` + validator 分层；结果写 `asset_evaluation_runs.checks` | `shadow` 只记录，`on` 作为冻结门禁 |
| 类型详情版本快照 | 缺 | 薄桥接表（ontology_spec 等），不复制全部作者数据 | 单写：只在新 freeze 写；旧数据不回填（除显式迁移） |
| 依赖图 | draft 依赖分散 | freeze 时汇入 `asset_dependencies`；类型依赖规则校验 | 同事务写；旧表保留 authoring |
| Build/Release | 不含新类型 | 扩展 usage mapping、dependency_manifest、release entry | 新 Release 才含；旧 Release 不变 |
| Manifest/ARTIFACT | 无 ONTOLOGY | 添加 entry/内容路由/节点能力门禁 | 节点升级后开启；旧节点不下发 |
| UI | 只有 draft/通用版本页 | 冻结版本详情/类型 schema/digest/只读 OWL 兼容视图 | 不双编辑两套格式 |

#### 1.3.5 Ontology 现状与 M1 的关系：**新增并行 schema，不替换**

| 维度 | 现状（OWL/Studio） | M1 目标（声明式 YAML） | 关系 |
|---|---|---|---|
| 入口 | `ontology-studio.ts` + `OntologyWorkspace` + `modeling_sessions`/OWL 产物；`studio-validation.ts` 校验 `objectTypes/links/functions/actions/mappings` | YAML 六类（Domain/ObjectType/Property/Relation/Action/Rule）+ JSON Schema | **新增**；两套 schema version 共存 |
| 存储 | `ontology_details/terms/relations/imports/mappings/...`（asset-scoped 当前态）+ `asset_version.schema`（OWL JSON） | `ontology_spec`（version snapshot）+ `asset_artifact`（compiled JSON） | **复用资产身份/版本/依赖/评估/审计**；新增版本快照 |
| 校验 | `validateStudioContent('ontology')`（OWL 结构/映射 review） | L0 语法 + L1 Schema + L2 Semantic + L3 Dependency/L4 Ready | **并存**；M1 不依赖 OWL 校验器 |
| 依赖 | `ontology_imports`（精确 imported_version）、`asset_dependencies` 通用边 | YAML/AssetVersion 依赖 → `asset_dependencies`（relation_class=imports/uses） | **复用并汇入**；`ontology_imports` 作为 authoring 依赖源 |
| 交付 | 无 `ONTOLOGY` Manifest；不进入 Session | `ONTOLOGY` + `ARTIFACT` + loadReport | **新增**；M1 才可交付 |
| 旧资产 | 已冻结 OWL 版本可查看/回放 | 不自动转换、不重写 digest；如需 Session 交付，**新建 M1 版本** | 旧 `owl/v0` 只读；新 `eaagp.ontology/v1` 新写 |

**结论**：

- **不替换** OWL Studio/typed tables；它们继续作为 legacy authoring/read（`eaagp.ontology.owl/v0`）。
- M1 **新增** `ontology_spec` + YAML compiler + `eaagp.ontology/v1`；`ontology_details/terms` 可在 P1 做“M1 投影/术语映射”扩展，但 M1 不依赖它们。
- 不自动做 OWL↔YAML 转换；若后续需要，另立“迁移/转换工具”卡（有损转换需人工评审），避免冻结时隐式生成第二套语义。
- UI 按 `schema_version` 分支：旧资产显示 OWL/只读；新资产显示 YAML 编辑器/编译结果；**同一资产禁止 OWL/YAML 双写**。

#### 1.3.6 MKT 现状与目标产品层：**扩展 Listing/Grant，不并行建第二套**

**现状**：

- `market_listing` + `market_listing_revision`：Listing 状态 `DRAFT/IN_REVIEW/PUBLISHED/REJECTED/UNLISTED`；revision 状态 `DRAFT/SUBMITTED/SUPERSEDED`；revision 已带 `role_package_id/package_digest/release_id/release_content_digest/evaluation_* /capability_manifest/...`；
- `governance/src/market/listing*.ts`：`createListing/saveDraftRevision/submitListingRevision/publishListingFromApproval/unlist` + SEC 审核客户端/`registerListingApi`；
- `market_grant`：Grant 状态 `DRAFT/PENDING_APPROVAL/ACTIVE/REJECTED/REVOKED/EXPIRED/SUPERSEDED`，引用 listing/revision/role_package/release；`grant-api.ts`/`grant.ts`；
- `market_org_position_projection`：组织岗位投影；`market_session/market_lease` 是运行时对象，不是产品版本。

**目标 vs 映射**：

| 目标对象 | 与既有关系 | 新增/扩展 | 说明 |
|---|---|---|---|
| `AgentPackage` | 产品身份（非 Asset） | **新增** | 一个产品可引用多个 RolePackage/Release（Human doc3） |
| `AgentPackageRelease` | 产品可交付版本 | **新增** | 固定 role_package/release + capability manifest + eval digest；不能替代 `PackageRelease` |
| `Listing` | 市场展示 | **扩展现有 `market_listing`** | 加 `agent_package_id/agent_package_release_id`（nullable）；现有 revision 的 role_package/release 可用于回填；不新建 Listing 表 |
| `Application` | 用户申请记录 | **新增** | Approval 仍在 SEC（`approvals`），Application 只是 MKT 业务请求 |
| `Subscription` | 订阅关系 | **新增** | 只做关系/周期/状态，**不做计费**；不复用 automation dispatch 的 subscription |
| `Grant` | 使用授权关系 | **扩展现有 `market_grant`** | 加 `agent_package_release_id`（nullable）；旧 Grant 保持兼容；Grant 仍归 MKT |

**迁移/回填建议**：

- 现有 Listing/Revision 保持不变；新增 `agent_package`/`agent_package_release`，用确定性 ID（如 `agentpkg.<listing_id>` / `agentrel.<listing_id>.<revision_digest>`）从 revision 回填，幂等；
- 现有 `market_grant` 加 nullable release 引用；旧 Grant 继续可用，新 Grant 带产品版本；
- **不做**第二套 `market_listing_v2`/`catalog`；Catalog 查询用现有 Listing + 新 package 视图；
- `market_listing` 的 `status` 与 `AgentPackageRelease.status` 分离：Listing 重新上架不应改变产品版本；产品版本冻结不应自动上架。

#### 1.3.7 迁移与回滚（针对既有表）

| 步骤 | 操作 | 兼容/回滚 |
|---|---|---|
| M1 | 新增 `asset_type*`、`asset_artifact`、`asset_permission`、`asset_lifecycle_event`、`ontology_spec` 等表；`asset_version`/`asset_dependencies`/`asset_drafts` 加可空列 | 旧代码忽略新表/列；回滚不删 |
| M2 | 种子 `asset_type` + schema versions；`asset_definition.kind → asset_type_code` 回填（可空/幂等）；旧 `kind` 保留 | 视图/兼容查询；回滚只关 flag |
| M3 | 新 freeze adapter 上线（`shadow`→`on`）；旧数据不回填类型快照 | shadow 阶段只写影子/日志；rollback 关 flag 回旧 freeze |
| M4 | `ONTOLOGY` Manifest/ARTIFACT 上线（capability gate）；先升级节点，再按能力下发 | 关闭 gate/flag；已生成版本保留但不注入 |
| M5 | MKT 回填 AgentPackage/Release（从 Listing revision）；Listing/Grant 加引用列 | 回填幂等；旧 Listing/Grant 路径不变；回滚保留新表为 dormant |
| 数据校验 | 计数/摘要抽样/依赖边比对/旧版本 digest 不变 | 任何回填不修改历史 `content_digest` |

- 所有迁移 expand-only、幂等；不重命名/不删除一期表；不为回填改写旧版本内容。
- 旧 Studio 继续写 draft/current 表；新类型冻结才写桥接表；过渡期双读（旧字段优先/新字段补充）由 feature flag 控制。

#### 1.3.8 二期真正要“造”的清单（相对既有实现）

| 类别 | 清单 | 标签 |
|---|---|---|
| **必须新造（P0/M1）** | 1. AssetType Registry（表+API+schema 版本）<br>2. YAML parser + Ontology Compiler（source/compiled digest）<br>3. 分层 Validator + 稳定错误码<br>4. `ontology_spec`/`asset_artifact` + freeze adapter 框架<br>5. `ONTOLOGY` SessionManifest entry + artifact 内容路由 + 节点 ontology provider<br>6. capability gate（节点 entryTypes 握手）<br>7. AssetPermission 表+资产 API 强制<br>8. 迁移/回填/双写开关 + E2E/负向测试 | 🧭 计划 |
| **改造既有（不重写）** | 1. `asset_version`/`asset_definition`/`asset_drafts`/`asset_dependencies` 加列<br>2. `ontology_details/terms/imports` 等作为 authoring 保留，接 freeze 快照<br>3. `knowledge_*`/`schema_*`/`tool_*`/`context_*` 加薄桥接；`tool_dependencies` 汇入资产依赖<br>4. `USAGE_TYPE_TO_ENTRY`/`collectManifestEntries`/`release manifest` 扩展<br>5. `session-artifact-content` 从 SKILL-only 扩展为类型分派<br>6. `market_listing`/`market_grant` 加产品版本引用；`market_listing` 演进为 Listing 层<br>7. Studio UI 增加冻结版本/编译产物/YAML 编辑器（旧 OWL 只读） | 🔧 改造 |
| **直接复用（不造）** | `asset_definition/version/variant`、`asset_drafts`、`asset_dependencies`、`asset_evaluation_runs`、`asset_audit_event`、`asset_health_snapshots`、`asset_candidates`、`role_package*`、`build_artifact`、`package_release`、`release_manifest`、Studio 模块/类型表、控制台 Studio 页面、PDP/PEP/`approval*`、`market_listing/revision/grant`、`market_session/lease` | ♻️ 复用 |
| **不做（保留边界）** | 图数据库/Studio M3；第二套 Asset Catalog/Registry；第二套 MKT Listing；计费；任意脚本 Rule；把外部 RAG/Gateway/Vault/OTel 当治理系统；OWL↔YAML 自动转换；自动发布 | 🚫 不做 |

---

## 2. Asset Model V2 元模型

### 2.1 设计原则

1. **一个身份、一个不可变版本**：Asset 身份与版本继续由 `asset_definition/asset_version` 承担；类型化只增加内容结构，不另建影子资产表。
2. **统一元数据与专业内容分离**：所有类型共享生命周期、Owner、租户、版本、依赖、评估、权限、发布；专业内容放类型详情表/有界产物。
3. **有界 JSONB**：允许 JSONB 承载“小配置/规范化编译产物”，但禁止把文档全文、chunk 列表、图谱全量、索引二进制塞进单个 JSONB；单值上限必须由 schema/服务端校验（建议 ≤1 MiB）。
4. **Source of Truth 明确**：Ontology 以 YAML 源为 SoT、编译 JSON 为交付表示；Knowledge 以源文档 + 索引构建记录为 SoT；Tool 以定义 + connector 绑定为 SoT。
5. **冻结不可变**：版本冻结后内容不可修改；变更必须产生新 `asset_version`；评估状态等“运行态字段”可更新，但不得改变内容摘要。
6. **Expand-only**：所有表/列新增均可回滚（旧代码忽略新列）；不重命名、不删除一期表；迁移脚本幂等。

### 2.2 统一元模型实体

| 实体 | 职责 | 关系 |
|---|---|---|
| `Asset`（`asset_definition`） | 逻辑身份、类型、Owner、租户、当前版本、治理状态 | 1—N AssetVersion |
| `AssetVersion`（`asset_version`） | 不可变版本、来源/编译/内容摘要、schema 版本、依赖、ACL 快照 | N—N Dependency；1—N Artifact |
| `AssetArtifact`（新增） | 源文件、编译产物、索引构建、评估报告的**大对象/有界产物**记录 | N—1 AssetVersion |
| `AssetDependency`（`asset_dependencies`） | 精确版本依赖（类型感知关系） | 自关联 |
| `AssetEvaluation`（`asset_evaluation_runs`） | Evaluator 运行记录与判定 | N—1 AssetVersion |
| `AssetType` / `AssetTypeSchema`（新增） | 类型注册、JSON Schema 版本、能力声明 | 1—N Asset |
| `AssetPermission`（新增） | 资产维护权限（ASSET 域） | 1—N Subject |
| `AssetLifecycleEvent`（新增） | 生命周期/发布审计（不把状态历史塞进 JSONB） | N—1 Asset/Version |

#### 2.2.1 统一元数据字段集（跨类型）

| 元数据域 | 必填/可选 | 字段（建议） | 说明 |
|---|---|---|---|
| Asset | 必填 | `id, asset_type_code, name, owner, tenant_id, status, current_version, created_at, updated_at` | 身份/归属/生命周期；`labels JSONB` 可选且有界（≤4 KiB） |
| Version | 必填 | `id, asset_id, version, type_schema_version, content_digest, source_digest, compiled_digest, compiler_version, created_by, created_at` | 内容摘要与来源；旧类型 `source/compiled` 可空 |
| Dependency | 必填 | `source_version_id, target_version_id, target_type_code, relation_class, source_path, required, compatibility_policy, review_status, dependency_digest` | 精确版本；`relation_class` 见 §4 |
| Evaluation | 必填 | `asset_version_id, content_digest, evaluator_set, dataset_version, gate_version, status, checks, binding_digest` | 绑定 eval 集合/版本，保证可复现 |
| Artifact | 必填 | `asset_version_id, artifact_kind, media_type, digest, size_bytes, storage_uri/inline_json` | 大对象/有界产物；见 §2.4.3 |

### 2.3 类型化详情边界

| 类型 | 统一元数据 | 类型化详情（计划） | 交付形态 | M1? |
|---|---|---|---|---|
| Ontology | Asset/Version/Dependency/Eval/ACL | `ontology_spec` + 规范化 `ontology_object_type/property/relation/action/rule`（或 M1 先只 `ontology_spec`） | Manifest `ONTOLOGY` + ARTIFACT（compiled JSON） | ✅ |
| Knowledge | 同上 | `knowledge_base`（源引用/解析配置/切分/检索策略/ACL）、`knowledge_index_build`（外部索引 ref/digest） | Manifest `KB` + CONNECTOR/REFERENCE | P1 身份与检索契约，引擎集成 P1/P2 |
| Tool | 同上 | `tool_definition`（runtimeToolName/输入输出 schema/风险/模式）、复用 `connector`/`tool_connector_bindings` | Manifest `TOOL` GATEWAY/CONNECTOR | P1 治理骨架 |
| Context | 同上 | `context_definition`（source_kind/scopes/freshness/auth_requirements），复用 `context_provider_definitions` | Manifest `MEMORY`/CONFIG 或 Context Resolver 注入 | P2 |
| Schema | 同上 | `schema_definition`（JSON Schema/版本）或继续 `asset_version.schema` | Manifest 依赖/构建内联 | P1 |
| Prompt | 同上 | `prompt_definition`（模板/变量/模型约束） | Manifest `MODEL`/CONFIG 或 Skill 内嵌 | P2 |
| Skill | 一期已有 | 继续 `asset_version.schema` + `skill_bundle` | Manifest `SKILL` ARTIFACT | 不变 |

> 边界原则：**统一治理，不统一内容**；每类资产保留专业引擎（Ontology Compiler、Knowledge Adapter、Tool Gateway、Context Resolver），但都通过 AssetType Registry 接入同一版本/依赖/评估/发布/交付链路。

### 2.4 表结构建议（expand-only，M1 最小集）

> 迁移编号建议从 `migration-v52` 起；以下为逻辑 DDL，正式实施前需数据组评审。所有表带 `created_at`，默认值 `now()`。

#### 2.4.1 扩展 `asset_version`（不破坏一期）

```sql
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS asset_type_code TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS type_schema_version TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS source_digest TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS compiled_digest TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS compiler_version TEXT;
-- 兼容语义：一期类型 content_digest 不变；有 compiler 的类型 content_digest = compiled_digest（见 §5.6）
CREATE INDEX IF NOT EXISTS idx_asset_version_type ON asset_version(asset_type_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_version_compiled_digest ON asset_version(compiled_digest);
```

#### 2.4.2 AssetType Registry（详见 §3）

```sql
CREATE TABLE IF NOT EXISTS asset_type (
  code                TEXT PRIMARY KEY,             -- ontology/knowledge/tool/context/schema/prompt/skill
  display_name        TEXT NOT NULL,
  content_model       TEXT NOT NULL CHECK (content_model IN ('typed','bounded_json','hybrid')),
  manifest_type       TEXT,                         -- 映射到 SessionManifest EntryType
  delivery_channels   JSONB NOT NULL DEFAULT '[]',  -- ['ARTIFACT'] 等
  lifecycle_policy    JSONB NOT NULL DEFAULT '{}',
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS asset_type_schema (
  asset_type_code     TEXT NOT NULL REFERENCES asset_type(code),
  schema_version      TEXT NOT NULL,                -- eaagp.ontology/v1 等
  json_schema         JSONB NOT NULL,               -- 有界；完整契约放 docs/contracts
  compiler_id         TEXT,
  compiler_version    TEXT,
  status              TEXT NOT NULL DEFAULT 'active',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_type_code, schema_version)
);

CREATE TABLE IF NOT EXISTS asset_type_evaluator (
  asset_type_code     TEXT NOT NULL REFERENCES asset_type(code),
  evaluator_id        TEXT NOT NULL,
  evaluator_version   TEXT NOT NULL,
  config              JSONB NOT NULL DEFAULT '{}',
  status              TEXT NOT NULL DEFAULT 'active',
  PRIMARY KEY (asset_type_code, evaluator_id, evaluator_version)
);

CREATE TABLE IF NOT EXISTS asset_type_adapter (
  asset_type_code     TEXT NOT NULL REFERENCES asset_type(code),
  adapter_id          TEXT NOT NULL,
  protocol            TEXT NOT NULL,                -- mcp/http/ragflow/otel...
  capabilities        JSONB NOT NULL DEFAULT '[]',
  status              TEXT NOT NULL DEFAULT 'active',
  PRIMARY KEY (asset_type_code, adapter_id)
);
```

#### 2.4.3 通用产物、权限、生命周期、依赖扩展

```sql
CREATE TABLE IF NOT EXISTS asset_artifact (
  artifact_id         TEXT PRIMARY KEY,
  asset_version_id    TEXT NOT NULL REFERENCES asset_version(id),
  tenant_id           TEXT NOT NULL DEFAULT 'default',
  artifact_kind       TEXT NOT NULL CHECK (artifact_kind IN ('SOURCE','COMPILED','INDEX_SNAPSHOT','EVAL_REPORT')),
  media_type          TEXT NOT NULL,
  digest              TEXT NOT NULL,                -- sha256:...
  size_bytes          BIGINT NOT NULL CHECK (size_bytes >= 0),
  storage_uri         TEXT,                         -- 对象存储引用；M1 可先存 ontology_spec
  inline_json         JSONB,                        -- 仅限有界产物（<=1 MiB），与 storage_uri 二选一
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (asset_version_id, artifact_kind, digest)
);

CREATE TABLE IF NOT EXISTS asset_permission (
  asset_id            TEXT NOT NULL REFERENCES asset_definition(id),
  tenant_id           TEXT NOT NULL,
  subject_type        TEXT NOT NULL CHECK (subject_type IN ('user','team','role','tenant')),
  subject_id          TEXT NOT NULL,
  permission          TEXT NOT NULL CHECK (permission IN ('READ','EDIT','MAINTAIN','PUBLISH')),
  effect              TEXT NOT NULL DEFAULT 'ALLOW' CHECK (effect IN ('ALLOW','DENY')),
  granted_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_id, subject_type, subject_id, permission)
);

CREATE TABLE IF NOT EXISTS asset_lifecycle_event (
  event_id            TEXT PRIMARY KEY,
  asset_id            TEXT NOT NULL REFERENCES asset_definition(id),
  asset_version_id    TEXT REFERENCES asset_version(id),
  from_status         TEXT,
  to_status           TEXT NOT NULL,
  actor               TEXT,
  reason              TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_asset_lifecycle_asset ON asset_lifecycle_event(asset_id, created_at DESC);

ALTER TABLE asset_dependencies ADD COLUMN IF NOT EXISTS target_type_code TEXT;
ALTER TABLE asset_dependencies ADD COLUMN IF NOT EXISTS declared_digest TEXT;
ALTER TABLE asset_dependencies ADD COLUMN IF NOT EXISTS relation_class TEXT; -- type-aware 关系（见 §4）
CREATE INDEX IF NOT EXISTS idx_asset_dependencies_target_type ON asset_dependencies(target_type_code);
```

#### 2.4.4 Ontology 类型化详情（M1）

```sql
CREATE TABLE IF NOT EXISTS ontology_spec (
  asset_version_id     TEXT PRIMARY KEY REFERENCES asset_version(id),
  api_version          TEXT NOT NULL,               -- eaagp.io/v1
  schema_version       TEXT NOT NULL,               -- eaagp.ontology/v1
  domain_id            TEXT NOT NULL,
  source_digest        TEXT NOT NULL,
  compiled_digest      TEXT NOT NULL,
  compiler_version     TEXT NOT NULL,
  source_yaml          TEXT NOT NULL,               -- 有界（建议 <=512 KiB）
  compiled             JSONB NOT NULL,              -- 规范化编译产物（有界，建议 <=1 MiB）
  schema_valid         BOOLEAN NOT NULL DEFAULT false,
  semantic_valid       BOOLEAN NOT NULL DEFAULT false,
  dependency_valid     BOOLEAN NOT NULL DEFAULT false,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 可选：M1 后期投影，供搜索/影响分析；M1 若工期紧可先不建，只保留 ontology_spec
CREATE TABLE IF NOT EXISTS ontology_object_type (
  asset_version_id     TEXT NOT NULL REFERENCES ontology_spec(asset_version_id),
  object_id            TEXT NOT NULL,
  name                 TEXT NOT NULL,
  ordinal              INTEGER NOT NULL,
  PRIMARY KEY (asset_version_id, object_id)
);
CREATE TABLE IF NOT EXISTS ontology_property (
  asset_version_id     TEXT NOT NULL REFERENCES ontology_spec(asset_version_id),
  object_id            TEXT NOT NULL,
  property_name        TEXT NOT NULL,
  property_type        TEXT NOT NULL,
  required             BOOLEAN NOT NULL DEFAULT false,
  ref_object_id        TEXT,
  PRIMARY KEY (asset_version_id, object_id, property_name)
);
CREATE TABLE IF NOT EXISTS ontology_relation (
  asset_version_id     TEXT NOT NULL REFERENCES ontology_spec(asset_version_id),
  relation_id          TEXT NOT NULL,
  from_object_id       TEXT NOT NULL,
  to_object_id         TEXT NOT NULL,
  relation_type        TEXT NOT NULL,
  cardinality          TEXT NOT NULL,
  PRIMARY KEY (asset_version_id, relation_id)
);
CREATE TABLE IF NOT EXISTS ontology_action (
  asset_version_id     TEXT NOT NULL REFERENCES ontology_spec(asset_version_id),
  action_id            TEXT NOT NULL,
  target_object_id     TEXT NOT NULL,
  tool_ref             TEXT NOT NULL,
  PRIMARY KEY (asset_version_id, action_id)
);
CREATE TABLE IF NOT EXISTS ontology_rule (
  asset_version_id     TEXT NOT NULL REFERENCES ontology_spec(asset_version_id),
  rule_id              TEXT NOT NULL,
  expression           JSONB NOT NULL,
  severity             TEXT NOT NULL DEFAULT 'error',
  PRIMARY KEY (asset_version_id, rule_id)
);
```

> 若 M1 只建 `ontology_spec`、不建投影表，**必须**保证 `compiled` 有界且可被 compiler 完整重建；投影表是“查询友好”，不是 SoT。

### 2.5 “避免巨型 JSONB”的硬规则

1. 单 JSONB 值 >1 MiB 必须落 `asset_artifact`（`storage_uri` 或分块对象存储），禁止继续塞 `asset_version.schema`。
2. 文档正文、chunk、向量、图谱全量、索引文件**不得**进入 `asset_version.schema`/单个 JSONB；Knowledge 用 `knowledge_documents/chunks`/外部索引构建记录，Ontology 用 `ontology_spec`（有界 compiled）+ 投影表。
3. JSON Schema 只放**类型契约**，不放业务数据；类型 schema 版本化（`asset_type_schema`），不覆盖旧版本。
4. 任何 JSONB 写入前由类型 compiler/validator 校验大小、字段白名单、`additionalProperties=false`。
5. 生命周期状态历史落 `asset_lifecycle_event`，不要塞进 `asset_definition.status` 的 JSON。

### 2.6 生命周期

沿用 Human 文档建议：`DRAFT → VALIDATED → FROZEN → EVALUATED → APPROVED → PUBLISHED → DEPRECATED`。

- `FROZEN` 之后内容不可变；`EVALUATED/APPROVED/PUBLISHED` 是治理状态，可基于同一版本多次评估/审批，但需记录在 `asset_lifecycle_event`/evaluation 表。
- `asset_definition.status` 保留一期兼容（`draft` 等）；二期用 `asset_lifecycle_event` 作为权威历史，新增列/枚举需 expand-only 且先文档化。
- 一期 `asset_version.eval_status` 继续表示最近评估结果，不作为发布门禁唯一依据；发布门禁必须绑定 `asset_evaluation_runs` 的 checks/digest（一期已有 `assetEvaluationClosure`/release 绑定，可扩展）。

---

## 3. AssetType Registry

### 3.1 目标

把“类型”从代码里的 `if (kind === 'ontology')` 提升为**可注册、可版本化、可校验**的数据/接口：

- 新类型不需要改所有路由/编译器；注册后自动获得 validate/compile/freeze/evaluate/manifest 映射。
- 每个类型声明：JSON Schema、内容模型、允许依赖、Evaluator、Adapter、Manifest type、交付通道、生命周期策略。
- Schema 多版本共存（旧资产按旧 schema_version 校验/回放；新冻结用新版本）。

### 3.2 Type Definition Schema（`asset_type` + `asset_type_schema`）

```json
{
  "code": "ontology",
  "displayName": "Ontology",
  "contentModel": "hybrid",
  "schemaVersion": "eaagp.ontology/v1",
  "manifestType": "ONTOLOGY",
  "deliveryChannels": ["ARTIFACT"],
  "allowedDependencies": {
    "uses": ["tool", "schema"],
    "extends": ["ontology"]
  },
  "compiler": { "id": "ontology-compiler", "version": "0.1.0" },
  "evaluators": [
    { "id": "ontology.semantic", "version": "1" },
    { "id": "ontology.dependency", "version": "1" }
  ],
  "limits": { "sourceBytes": 524288, "compiledBytes": 1048576, "maxObjects": 500, "maxRules": 200 }
}
```

### 3.3 编译/校验接口契约（M1 最小）

统一采用“纯函数 + 无副作用”的 contract，HTTP 路由只是薄封装；编译器不得写库，冻结事务负责落库。

#### 3.3.1 内部 TS 接口（建议）

```ts
export type ValidationStage = 'SCHEMA' | 'SEMANTIC' | 'DEPENDENCY' | 'BUILD';
export interface Diagnostic {
  stage: ValidationStage;
  code: string;             // 稳定错误码，如 ONT_OBJECT_REF_UNRESOLVED
  path: string;             // JSON Patch 风格：/objects/0/properties/1/type
  message: string;
  severity: 'ERROR' | 'WARNING';
}
export interface CompiledAsset {
  schemaVersion: string;
  compilerVersion: string;
  compiled: Record<string, unknown>;  // 规范化、键排序、可直接 canonicalJson
  sourceDigest: string;               // sha256(raw source bytes)
  compiledDigest: string;             // sha256(canonicalJson(compiled 去掉自身 digest 字段))
}
export interface AssetCompiler {
  id: string;
  version: string;
  supports(schemaVersion: string): boolean;
  compile(input: { source: string | Buffer; mediaType: string; schemaVersion: string }): Promise<{ compiled?: CompiledAsset; diagnostics: Diagnostic[] }>;
}
export interface AssetEvaluator {
  id: string;
  version: string;
  evaluate(input: { assetVersionId: string; context: Record<string, unknown> }): Promise<{ checks: Array<{ key: string; passed: boolean; evidence?: unknown; message?: string }> }>;
}
export interface AssetAdapter {
  id: string;
  delivery(input: { assetVersionId: string }): Promise<{ manifestType: string; delivery: string; digest: string; metadata: Record<string, unknown> }>;
  load?(input: { assetVersionId: string; sessionId: string }): Promise<{ ok: boolean; evidence?: unknown }>;
}
```

#### 3.3.2 HTTP 契约（建议，`/api/v1`，additive）

| 方法/路径 | 用途 | 关键返回 |
|---|---|---|
| `GET /api/v1/asset-types` | 列出 active 类型与 schema 版本 | `items[]`（code/displayName/schemaVersions/deliveryChannels） |
| `GET /api/v1/asset-types/:code` | 类型详情 | `asset_type` + `asset_type_schema[]` + evaluators/adapters |
| `POST /api/v1/asset-types/:code/validate` | 校验草稿内容（不落库） | `{valid, schemaVersion, diagnostics[], digests?}`；失败 422 |
| `POST /api/v1/asset-types/:code/compile` | 编译 source（不落库） | `{compiled, sourceDigest, compiledDigest, compilerVersion, diagnostics[]}` |
| `POST /api/v1/assets/:id/drafts/:draftId/freeze` | **扩展**：走 registry 校验/编译后冻结 | 现有响应 + `sourceDigest/compiledDigest/typeSchemaVersion` |
| `POST /api/v1/asset-evaluation-runs` | **扩展**：按 `asset_type_code` 选 Evaluator | 现有响应 + `evaluators[]` |

约束：

- `validate/compile` 必须**幂等、纯函数**（同一输入/版本 → 同一输出/摘要）；不允许在编译器里读节点、调用外部系统、写库。
- `schemaVersion` 必须显式传入；缺省不得用“latest”，冻结时 resolver 必须解析到具体版本。
- 失败返回结构化 diagnostics，禁止只返回一句话；错误码稳定，便于测试与 UI 定位。
- 旧资产（一期 `kind=tool/skill/...`）通过默认 schema_version 映射，不需要重新冻结；新冻结才写 `asset_type_code/type_schema_version`。

### 3.4 Evaluator / Adapter 注册

- Evaluator 注册表存 `asset_type_evaluator`，实施时以**进程内模块映射**（编译期注册）为主；DB 只存 id/version/config，不允许运行任意用户代码。
- Evaluator 输出统一 `checks[]`，写入 `asset_evaluation_runs.checks`；发布门禁绑定 `(asset_version_id, content_digest/compiled_digest, evaluator set, dataset/gate version)`（一期 `computeEvaluationBindingDigest` 可扩展）。
- Adapter 是“类型 → 交付/装载/外部引擎”的唯一出口；Knowledge/RAGFlow、Tool/Gateway 等 Adapter 在 §7 定义边界；M1 Ontology Adapter 仅负责 Manifest 映射与 artifact 内容描述。
- 注册失败/版本不存在必须 fail-closed（422/500 可区分），不得静默跳过校验。

---

## 4. 依赖与闭包

### 4.1 现状（一期）

- 依赖必须是**精确 AssetVersion ID**（`EXACT_DEPENDENCY_VERSION_REQUIRED`），禁止 latest/stable。
- 冻结时校验：目标存在、同租户、目标 deprecated、版本 deprecated、成环（`wouldCycle`）→ 失败。
- 依赖边写 `asset_dependencies`，含 `relation_type/source_path/required/review_status/dependency_digest`。
- BuildArtifact 固定 RolePackage + 依赖闭包，`dependency_manifest`/`content_digest` 可复算；ReleaseManifest L1/L2 摘要+签名固定条目。
- 影响分析：`/assets/:id/impact` 反向 BFS（≤6 跳），返回受影响版本/RolePackage/BuildArtifact/Release/Assignment。

### 4.2 V2：类型感知依赖

#### 4.2.1 关系分类（建议枚举）

| relation_class | 语义 | 允许的 source → target（示例） |
|---|---|---|
| `uses` | 通用使用 | 任意 → 任意（默认） |
| `imports` | 引用结构/定义 | ontology → schema/ontology；skill → tool/schema |
| `extends` | 继承/覆盖 | ontology → ontology；skill → skill（M2） |
| `constrains` | 约束 | ontology/schema → schema |
| `maps_to` | 语义映射 | ontology → knowledge/schema（M2） |
| `retrieves` | 检索依赖 | knowledge → knowledge_source/index（外部，不溶于图） |
| `executes` | 动作绑定 | ontology.action.toolRef → tool AssetVersion |
| `renders` | 模板依赖 | prompt → context/schema（P2） |

- Type Registry 声明 `allowedDependencies`；冻结时校验 source/target 类型与 relation_class 是否允许。
- 所有边仍指向**精确 versionId**；`compatibility_policy` 保留（`backward-compatible`/`exact`），M1 只支持 `exact`，其他策略需 ADR。

#### 4.2.2 解析器契约

```ts
export interface DependencyResolver {
  resolve(input: {
    tenantId: string;
    root: { assetType: string; versionId: string };
    relationClasses?: string[];
    maxDepth?: number;   // 默认 8，超过拒绝或标记 truncated
  }): Promise<{
    nodes: Array<{ versionId: string; assetType: string; version: string; digest: string }>;
    edges: Array<{ fromVersionId: string; toVersionId: string; relationClass: string; sourcePath?: string; required: boolean }>;
    diagnostics: Diagnostic[];
  }>;
}
```

- `required=true` 的缺失/版本不匹配 → 冻结 fail-closed；`required=false` → 允许但写 degradation 记录。
- 跨租户依赖默认拒绝；需要显式治理契约（类型/审批/白名单），M1 不做自动跨租户。
- 环：通用边禁止成环（一期已做）；`extends` 的语义继承环 M2 再评估。

### 4.3 BuildArtifact 固定

- Build 只读**已冻结**的 AssetVersion 和精确依赖；产出 `build_artifact.dependency_manifest` 必须包含：`assetId/versionId/version/type/digest/relationClass` 的闭包快照。
- DSH compiler 继续把 tool/skill 编入 preset；Ontology/Knowledge/Context 等通过 Manifest entry 交付，不要求编入 DSH patch，但**必须**进入 BuildArtifact 的 dependency_manifest 和 ReleaseManifest entries，确保“同一 Release 可重放”。
- 任何依赖闭包变化 → 新 BuildArtifact（新 `content_digest`），不允许原地更新；发布/Assignment 只认新 Artifact。

### 4.4 影响分析（最小实现，M1 即可用）

- M1 复用现有 `/assets/:id/impact`：补 `target_type_code` 过滤、返回类型/状态/当前版本；保持 ≤6 跳/上限 1000 节点，防爆炸。
- 需要新增：按 Session/Task 的“实际使用”影响（从 `market_session_manifest`/`task_run` 读取 entry digest）——M1 可只做“发布影响”，运行时使用影响 P1。
- 不在 M1 引入图数据库；现有 `asset_dependencies` 双索引（source/target）足够；若慢查询，加 `asset_closure` 缓存表（P2，需一致性/失效策略）。
- 影响分析输出必须区分**直接依赖/传递依赖/已发布 Release/在线 Assignment**，不能只给一串版本 ID。

---

## 5. Ontology M1 技术规格

### 5.1 范围与非目标

**M1 范围**：YAML 定义 → JSON Schema + 语义校验 → 编译 JSON（sourceDigest/compiledDigest）→ AssetVersion 冻结 → RolePackage 依赖 → BuildArtifact 固定 → SessionManifest `ONTOLOGY` Entry（ARTIFACT）→ 节点 loadReport 版本+digest → Runtime 提供只读语义上下文。

**M1 不做**（明确“不做”）：

- 不引入图数据库、不实现图查询/推理引擎；
- 不做可视化 Ontology Studio（M3）；
- 不做业务数据访问/写入；`Action.toolRef` 只声明引用，真正执行仍走 Tool Gateway + PDP/PEP；
- 不允许 Rule 执行任意 Python/JS/SQL；只允许受控声明式表达式；
- 不允许 Agent 自动发布；Agent 可辅助生成 YAML，但冻结/发布必须走治理门禁。

### 5.2 YAML 六类结构

```yaml
apiVersion: eaagp.io/v1
kind: Ontology
metadata:
  name: manufacturing
  version: 1.0.0
  description: 制造业务语义模型
  labels: { domain: manufacturing, owner: mfg-data-team }
domain:
  id: manufacturing
  name: 制造业务
objects:
  - id: ProductionOrder
    name: 生产订单
    primaryKey: orderId
    properties:
      - { name: orderId, type: string, required: true }
      - { name: productId, type: string, required: true }
      - { name: plannedQuantity, type: integer, minimum: 1 }
      - { name: status, type: enum, values: [pending, running, completed] }
  - id: ProductionLine
    name: 生产线
    primaryKey: lineId
    properties:
      - { name: lineId, type: string, required: true }
relations:
  - id: order_production_line
    from: ProductionOrder
    to: ProductionLine
    type: belongs_to
    cardinality: many_to_one
actions:
  - id: query_production_order
    name: 查询生产订单
    target: ProductionOrder
    toolRef: mes.queryProductionOrder
    input: { orderId: string }
    output: [ProductionOrder]
rules:
  - id: production_order_quantity_check
    name: 订单数量合法性检查
    severity: error
    expression:
      op: gt
      left: ProductionOrder.plannedQuantity
      right: 0
```

六类：

1. **Domain**：领域标识（`id/name`），一个 Ontology 一个 domain（M1）。
2. **ObjectType**：`id` PascalCase、`primaryKey`、`properties[]`；属性类型白名单 `string|integer|number|boolean|date|datetime|enum|reference`。
3. **Property**：`name`、`type`、`required`、`enum.values`、`reference.to`（引用其他 ObjectType）、约束（min/max/pattern）。
4. **Relation**：`from/to` 必须存在；`type` 白名单（如 `belongs_to|has_many|depends_on`）；`cardinality` 枚举。
5. **Action**：声明 `toolRef`，不执行；M1 要求 `toolRef` 为稳定逻辑名，冻结时检查是否在依赖 Tool 集合中（见 §5.5）。
6. **Rule**：受控表达式 `{op, left, right}`；M1 操作符白名单 `eq/neq/gt/gte/lt/lte/in/between/and/or/not`；`left` 必须是 `Object.property` 或字面量，`right` 字面量或属性引用；禁止函数/脚本。

### 5.3 JSON Schema 要点

正式 schema 建议放 `docs/contracts/ontology-schema-v1.json`（实施时固化）。M1 最小结构如下（草稿，正式版补全 `$defs`/错误码注释）：

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "eaagp.ontology/v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["apiVersion", "kind", "metadata", "domain", "objects"],
  "properties": {
    "apiVersion": { "const": "eaagp.io/v1" },
    "kind": { "const": "Ontology" },
    "metadata": {
      "type": "object",
      "additionalProperties": false,
      "required": ["name", "version"],
      "properties": {
        "name": { "type": "string", "pattern": "^[a-z][a-z0-9-]{1,62}$" },
        "version": { "type": "string", "pattern": "^\\d+\\.\\d+\\.\\d+$" },
        "description": { "type": "string", "maxLength": 2000 },
        "labels": { "type": "object", "additionalProperties": { "type": "string" } }
      }
    },
    "domain": {
      "type": "object",
      "additionalProperties": false,
      "required": ["id", "name"],
      "properties": {
        "id": { "type": "string", "pattern": "^[a-z][a-z0-9-]{1,62}$" },
        "name": { "type": "string", "minLength": 1, "maxLength": 200 }
      }
    },
    "objects": {
      "type": "array", "minItems": 1, "maxItems": 500,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "name", "primaryKey", "properties"],
        "properties": {
          "id": { "type": "string", "pattern": "^[A-Z][A-Za-z0-9]*$" },
          "name": { "type": "string", "minLength": 1 },
          "primaryKey": { "type": "string" },
          "properties": {
            "type": "array", "minItems": 1, "maxItems": 200,
            "items": {
              "type": "object",
              "additionalProperties": false,
              "required": ["name", "type"],
              "properties": {
                "name": { "type": "string", "pattern": "^[a-z][A-Za-z0-9]*$" },
                "type": { "enum": ["string", "integer", "number", "boolean", "date", "datetime", "enum", "reference"] },
                "required": { "type": "boolean" },
                "values": { "type": "array", "items": { "type": "string" } },
                "reference": { "type": "string" },
                "minimum": { "type": "number" },
                "maximum": { "type": "number" },
                "pattern": { "type": "string" }
              }
            }
          }
        }
      }
    },
    "relations": {
      "type": "array", "maxItems": 1000,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "from", "to", "type", "cardinality"],
        "properties": {
          "id": { "type": "string", "pattern": "^[a-z][a-z0-9_]{1,62}$" },
          "from": { "type": "string" },
          "to": { "type": "string" },
          "type": { "enum": ["belongs_to", "has_many", "has_one", "depends_on", "related_to", "refers_to", "stocked_in", "in"] },
          "cardinality": { "enum": ["one_to_one", "one_to_many", "many_to_one", "many_to_many"] }
        }
      }
    },
    "actions": {
      "type": "array", "maxItems": 200,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "name", "target", "toolRef"],
        "properties": {
          "id": { "type": "string", "pattern": "^[a-z][a-z0-9_]{1,62}$" },
          "name": { "type": "string", "minLength": 1 },
          "target": { "type": "string" },
          "toolRef": { "type": "string", "pattern": "^[a-z][a-z0-9]*(\\.[a-z0-9_-]+)+$" },
          "input": { "type": "object" },
          "output": { "type": "array", "items": { "type": "string" } }
        }
      }
    },
    "rules": {
      "type": "array", "maxItems": 200,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "name", "expression"],
        "properties": {
          "id": { "type": "string", "pattern": "^[a-z][a-z0-9_]{1,62}$" },
          "name": { "type": "string", "minLength": 1 },
          "severity": { "enum": ["error", "warning"] },
          "expression": { "type": "object" }
        }
      }
    }
  }
}
```

补充约束：

- `expression` 由语义校验器递归解析（`op` 白名单、`left/right` 类型、属性引用存在），JSON Schema 只保证它是对象；
- 对象/关系/动作/规则 id 全局唯一；关系端点必须存在；Action/ToolRef 见 §5.5；
- 必填：`apiVersion/kind/metadata/domain/objects`；
- `kind` 固定 `Ontology`；`apiVersion` 固定 `eaagp.io/v1`；
- `metadata.name` 匹配 `^[a-z][a-z0-9-]{1,62}$`；`metadata.version` 严格 semver；
- `objects[].id` 匹配 `^[A-Z][A-Za-z0-9]*$`；全局唯一；
- `relations[].id` 唯一；`from/to` 必须引用 `objects[].id`；
- `actions[].id` 唯一；`toolRef` 匹配 `^[a-z][a-z0-9]*(\\.[a-z0-9_-]+)+$`；
- `rules[].id` 唯一；`expression` 递归校验 op/操作数；
- 数组 `maxItems`：objects ≤500、properties/object ≤200、relations ≤1000、rules ≤200；
- 源 YAML ≤512 KiB、编译 JSON ≤1 MiB；超出 422 `ONT_SOURCE_TOO_LARGE`/`ONT_COMPILED_TOO_LARGE`。

> 实现选型：项目当前无 YAML/JSON Schema 依赖（`governance/package.json` 仅 pg/fastify/nats/casbin）。M1 建议**优先复用现有 `validateJsonSchema` 子集**并新增最小 YAML parser（或引入维护良好的 `yaml` 包，需 ADR/依赖评审）；不要在编译器里手写不完整的 YAML 解析。

### 5.4 Compiler 流水线

```text
Source YAML (bytes)                         // SoT
  └─ YAML Parser (syntax diagnostics)
      └─ Normalizer (IDs, default cardinality, URI names, key order)
          └─ L1 JSON Schema Validator
              └─ L2 Semantic Validator
                  └─ Compiled JSON (canonical)
                      ├─ sourceDigest   = sha256(raw YAML bytes)
                      └─ compiledDigest = sha256(canonicalJson(compiled))
```

规则：

- **确定性**：同一 YAML + compilerVersion 必须生成同一编译 JSON/digest；编译器不得读时钟、环境、随机数、外部系统。
- **规范化**：对象/关系/动作/规则按 id 排序；可选字段补默认值（如 `required:false`、`cardinality`）；保留注释在源文件，不进编译 JSON。
- **双摘要**：`source_digest` 记录 YAML 字节（审计/来源），`compiled_digest` 记录规范化 JSON（交付/Manifest/节点校验）；二者都写 `asset_version`/`ontology_spec`。
- **版本**：`compilerVersion` 进编译 JSON 的元数据，不参与 `compiledDigest`（否则升级编译器会造成“内容相同但 digest 变”）；若要绑定编译器版本，放入独立 `compiled_with` 字段并在评估记录中固定。
- **失败**：任何 stage 失败返回 diagnostics 与稳定错误码，不产生可冻结版本；冻结接口必须返回 422 + 首个关键错误。

### 5.5 Validator 分层

| 层 | 校验 | 失败示例 | 通过标志 |
|---|---|---|---|
| L0 语法 | YAML 可解析、UTF-8、大小限制 | `ONT_YAML_INVALID` | — |
| L1 Schema | JSON Schema 结构/类型/必填/额外字段 | `ONT_SCHEMA_INVALID` | `SCHEMA_VALID` |
| L2 Semantic | 对象/属性/关系/动作/规则引用、唯一 id、枚举/cardinality、表达式类型 | `ONT_OBJECT_REF_UNRESOLVED`/`ONT_RULE_TYPE_MISMATCH` | `SEMANTIC_VALID` |
| L3 Dependency | 依赖精确版本/类型允许/ToolRef 绑定/闭包/跨租户 | `ONT_TOOL_REF_UNBOUND`/`ONT_DEPENDENCY_CLOSURE_FAILED` | `DEPENDENCY_VALID` |
| L4 Build/Ready | 编译产物可进 BuildArtifact/Manifest、评估通过、signature | `ONT_COMPILED_DIGEST_MISMATCH` | `READY_FOR_BUILD` |

- L1/L2 是**编译期**校验（`/compile` 可执行）；L3 需要 DB/依赖图（冻结时）；L4 在发布/构建时。
- `ToolRef` 策略（建议默认）：若 Action 声明 `toolRef`，必须在 YAML `dependencies` 或 AssetVersion `deps` 中固定对应 Tool 精确版本；否则 L2 可 warning、L3 必须 error（`DEPENDENCY_VALID` 不通过）。这样“声明引用”与“可交付闭包”一致，又允许建模早期先写逻辑引用。
- 校验结果必须写入 `asset_evaluation_runs.checks`（或 ontology_spec 标志），可追溯“哪一层失败”。

### 5.6 AssetVersion / 摘要映射

- `asset_version.content_digest`：对 Ontology **等于 compiled_digest**（交付内容身份）；
- `asset_version.source_digest`：YAML 字节摘要（新增列）；
- `asset_version.compiled_digest`：编译 JSON 摘要（新增列；与 content_digest 同值，便于通用查询）；
- `asset_version.schema`：**不存完整内容**，只存有界描述符：
  ```json
  { "schemaVersion":"eaagp.ontology/v1", "domainId":"manufacturing",
    "objectCount":2, "relationCount":1, "actionCount":1, "ruleCount":1,
    "sourceDigest":"sha256:...", "compiledDigest":"sha256:...", "compilerVersion":"ontology-compiler/0.1.0" }
  ```
  完整 compiled JSON 放 `ontology_spec.compiled`/`asset_artifact`。
- `asset_definition.kind` 继续用 `ontology`（兼容现有 Studio/查询），新增 `asset_version.asset_type_code='ontology'`/`type_schema_version='eaagp.ontology/v1'` 区分新旧 schema。
- 旧 OWL Studio 生成的内容使用 `eaagp.ontology.owl/v0`，**不迁移、不改写**；新 M1 只接受 `eaagp.ontology/v1`；两套 schema 版本在 `asset_type_schema` 共存（见 §8）。

### 5.7 RolePackage / TaskDefinition 引用语法

**RolePackage（M1 主路径）**：

```json
{
  "assets": {
    "ontologies": [
      { "assetId": "ontology.manufacturing", "versionId": "assetv_...", "usageType": "ontologies" }
    ],
    "tools": [ { "assetId": "tool.mes.query", "versionId": "assetv_..." } ]
  }
}
```

- 引用必须是**精确 versionId**（不能只写 assetId/latest）；RolePackage 冻结时写入 `role_package_assets.usage_type='ontologies'`。
- Compiler/Manifest 映射：`USAGE_TYPE_TO_ENTRY` 增加 `ontologies:'ONTOLOGY'`；`collectManifestEntries` 增加 ONTOLOGY 分支：`digest=compiled_digest`、`delivery='ARTIFACT'`、`metadata={schemaVersion,compilerVersion,domain,sourceDigest}`。
- BuildArtifact `dependency_manifest` 必须包含 Ontology 版本/digest；DSH preset 不内联 Ontology，由 Manifest/ARTIFACT 交付。

**TaskDefinition（计划，当前代码无独立聚合）**：M1 不做新表；如需要，先以 RolePackage + `task_run` 承载。M2 引入时语法建议：

```yaml
taskType: production-order-query
ontologyRefs:
  - { assetId: ontology.manufacturing, versionId: assetv_... }   # 必须精确
contextRefs: [...]
```

解析规则：TaskDefinition 只能引用已冻结版本；Context Resolver 在创建 TaskRun 时把精确版本固化为 `task_run`/SessionManifest，不允许在运行时解析 latest。

### 5.8 SessionManifest `ONTOLOGY` Entry

建议 entry（M1）：

```json
{
  "type": "ONTOLOGY",
  "ref": "ontology.manufacturing",
  "version": "1.0.0",
  "digest": "sha256:<compiledDigest>",
  "delivery": "ARTIFACT",
  "mandatory": true,
  "metadata": {
    "schemaVersion": "eaagp.ontology/v1",
    "compilerVersion": "ontology-compiler/0.1.0",
    "domain": "manufacturing",
    "sourceDigest": "sha256:<sourceDigest>",
    "objectCount": 2
  }
}
```

实现变更点（计划）：

- `delivery/schema.ts`/`session-manifest.ts`：`EntryType` 增加 `ONTOLOGY`；`ENTRY_TYPES`/`DELIVERY_BY_TYPE`（`ONTOLOGY:['ARTIFACT']`）/`DEFAULT_MANDATORY`（true）增加映射。
- `node-agent/session-protocol.mjs`：同步 `ENTRY_TYPES`/`DELIVERY_BY_TYPE`；节点装载器对 `ARTIFACT` 的通用路径已存在，但需支持 ONTOLOGY 的 artifact 文件类型/落盘目录与 DSH 插件发现。
- `session-artifact-content` 契约/实现：当前字节只支持 SKILL payload（`docs/contracts/session-artifact-content.md` AC-INV-01/§3.1）；需扩展：
  - 对 `type=ONTOLOGY`，响应的字节 = `ontology_spec.compiled` 的 canonical JSON 字节；`digest` = manifest entry `digest` = compiledDigest；
  - 内容类型建议 `application/vnd.eaagp.ontology+json`；`X-EAAGP-Entry-Type: ONTOLOGY`；
  - handler 需按 entry.type 分派 `artifactContentBytes`，不得把 Ontology 当 Skill 解析。
- Node loadReport：`loaded[]` 增加/保持 `type/ref/version/digest/status`；Ontology 需额外回报 `metadata.sourceDigest`、`schemaVersion`、`compilerVersion`（可放 `loaded[].metadata`，由 `ready-evidence` 校验 version/digest；`market_ready_evidence.evidence.loaded` 持久化）。OBS 契约需登记（§8.4）。
- Manifest schema 版本：`eaagp.session-manifest/v1` 是严格枚举；新增 type 对旧节点是 breaking。建议 **capability gate**（见 §8.2）：节点上报支持的 entry types；只有支持 ONTOLOGY 的节点才收到含 ONTOLOGY 的 Manifest；否则 Release/Assignment 保持不含 Ontology 或拒绝。若无法保证节点升级，再引入 `v2` 并双版本读取。

### 5.9 Runtime 消费（M1）

- 节点把 ONTOLOGY artifact 落到会话 artifact 目录；新增 DSH 插件 `@mfg/ontology-context-provider`（计划）：
  - 只读加载 compiled JSON；
  - 向 Agent 暴露**语义定义**（对象/属性/关系/动作/规则）与只读查询工具（M1 只查定义，不查业务数据）；
  - 不直接连接 ERP/MES；Action 执行必须经 Tool Gateway + PDP/PEP；
  - 对 Agent 提供摘要/按需查询，避免一次性注入过大（受 token budget 限制）。
- `session loadReport` 必须能证明“加载了哪个版本/digest”，供 OBS/QA 追溯；节点离线时仍可由 DB 解释历史（与 OBS 一期原则一致）。

### 5.10 M1 验收（建议）

1. **正向**：制造 Ontology YAML（≥2 Object/1 Relation/1 Action/1 Rule）→ validate/compile → freeze（source/compiled digest 一致）→ RolePackage（ontologies）→ BuildArtifact（闭包包含）→ Release/Assignment → SessionManifest ONTOLOGY ARTIFACT → 节点 loadReport version/digest 匹配 → Agent 读取到语义。
2. **负向**：未知对象引用、关系端点不存在、Rule 类型错误、ToolRef 未绑定、编译产物 digest 不一致、跨租户依赖、超大源/编译产物 → 全部 fail-closed 且错误码可区分。
3. **安全**：Ontology 注入后无 Tool Grant/PDP 时仍不能访问 MES；Action 仅声明不执行；节点不能从本地路径伪造 digest。
4. **兼容**：旧 OWL Ontology 资产仍可查看/回放，不被改写；旧节点不会收到不支持的 entry。
5. **证据**：compile diagnostics、digest 对照、Manifest、ready evidence/loadReport、OBS 详情、真实任务截图/日志。

### 5.11 P0-7 场景映射：ERP 工单齐套检查（设计输入，待 Q1~Q3 确认）

> 来源：[P0-7 ERP 齐套检查场景 v0.1](./P0-7-ERP齐套检查场景-v0.1.md)（2026-11-24，DRAFT）+ [GP5.1 表结构摘录](./P0-7-ERP表结构摘录-GP51.md)。范围**仅 ERP 鼎捷 GP5.1，MES 本场景不用**；本场景作为 P0-3 Validator 与 P0-4 交付的**验收数据**，不是生产写授权。
> 细化设计输入：[P0-3 Validator 场景输入](./P0-3-Ontology-Validator-场景输入.md)、[P0-4 交付设计输入](./P0-4-Ontology-交付设计输入.md)。

#### 5.11.1 Ontology 对象/关系/动作/Rule（映射自场景 §4）

| ObjectType | 关键属性（来源字段） | 备注 |
|---|---|---|
| `WorkOrder` | `workOrderNo(sfb01)`、`status(sfb04)`、`productCode(sfb05)`、`qty(sfb08)`、`plannedStart(sfb13)`、`sourceOrderNo(sfb22)` | 生产工单/生产订单主对象（Q1 待确认是否等同 sfb） |
| `WorkOrderMaterial` | `workOrderNo(sfa01)`、`materialCode(sfa03)`、`requiredQty(sfa05)`、`issuedQty(sfa06)`、`unpreparedQty(sfa25)`、`warehouse(sfa30)` | 备料行；`availableQty`/`shortQty` 为 `eaagp.check_kitting` 计算的派生属性（见 §5.11.3） |
| `Material` | `materialCode(ima01)`、`name(ima02)`、`unit(ima25)`、`availableQty(ima262)` | 料件主档；聚合口径待 Q3 |
| `Inventory` | `materialCode(img01)`、`warehouse(img02)`、`location(img03)`、`lot(img04)`、`qty(img10)`、`availableFlag(img23)` | 库存明细；`img23='Y'` 过滤待确认 |
| `Warehouse` | `warehouseCode`（`img02` 去重；仓档待补） | M1 最小对象 |

关系：`WorkOrder --has_materials--> WorkOrderMaterial`、`WorkOrderMaterial --belongs_to--> WorkOrder`、`WorkOrderMaterial --refers_to--> Material`、`Material --stocked_in--> Inventory`、`Inventory --in--> Warehouse`。

动作（声明 `toolRef`，不执行）：

| Action | toolRef | 类型 | 授权边界 |
|---|---|---|---|
| `query_work_order` | `erp.query_work_order` | 读 | 会话/工具授权 + PDP/PEP |
| `query_work_order_materials` | `erp.query_work_order_materials` | 读 | 同上 |
| `query_inventory_availability` | `erp.query_inventory_availability` | 读 | 同上 |
| `check_kitting` | `eaagp.check_kitting` | 内部计算 | 同上（不访问 ERP 写） |
| `release_work_order` | `erp.update_work_order_status` | **写** | **PDP/PEP + 审批**；幂等键/前后状态/审计 |

Rule：`kitting_full`（逐行 `availableQty >= requiredQty`）、`no_shortage`（`sum(shortQty) == 0` 或等价派生属性为 0）；状态前置/目标值待 Q2 确认。

#### 5.11.2 P0-3 Validator 输入（详见 P0-3 设计输入）

- 正向 fixture：上述 5 个 ObjectType + 5 条 Relation + 5 个 Action（toolRef 与 Tool 依赖/白名单一致）+ 2 条 Rule；四层校验全部 PASS，编译 digest 稳定。
- 负向 fixture：无效 `toolRef`（如 `erp.unknown_tool`）/ 未绑定 Tool 依赖、Rule 引用不存在属性、Relation `from/to` 不存在、跨租户 import/依赖、重复 id、非法 status enum → 422 + 稳定诊断码/路径，不产生可冻结版本。
- **Rule 语法缺口**：M1 表达式若只支持 `Object.property`，无法表达 `sum(shortQty)`/跨行聚合；P0-3 需按设计输入采用“**派生属性**”（`availableQty`/`shortQty` 由 `check_kitting` 计算）或显式扩展聚合语法（需 ADR），不得用脚本绕过。
- P0-3 不做：ERP 查询/状态变更、Manifest、节点、UI；只做纯函数校验/编译。

#### 5.11.3 P0-4 交付输入（详见 P0-4 设计输入）

- `ONTOLOGY` Entry 的 compiled JSON 承载对象/关系/动作/Rule；`metadata` 可携带 `toolRefs[]`、counts、`schemaVersion`、`compilerVersion`、`sourceDigest`；**不得**携带 ERP 凭证/连接串。
- RolePackage 必须同时固定 Ontology 与 Tool 的精确 AssetVersion；Action.toolRef 在冻结时解析到 Tool 依赖；BuildArtifact `dependency_manifest` 包含 ontology + tool 版本/digest；Manifest 同时包含 `ONTOLOGY`(ARTIFACT) 与 `TOOL`(GATEWAY/CONNECTOR)。
- **Ontology 注入 ≠ 授权**：provider 只读语义；`update_work_order_status` 必须经 Tool Gateway → PDP/PEP；写操作需 Approval 策略；无授权/审批时 403 且不产生状态变更；读工具同样不能绕过会话/工具授权。
- **MCP adapter 边界**：ERP API → MCP 的字段映射、鉴权、超时/重试、限流、错误映射由 Adapter 承担；EAAGP 只掌握 Tool 定义、版本、授权决策与审计；写操作必须 `idempotencyKey` + 变更前后状态 + 审计，失败默认不自动重试（人工介入）。
- 场景 E2E：读工单/备料/库存 → 判定齐套/缺料 → 齐套时经授权/审批写状态 → 幂等重放 unchanged → 审计；负向：工单不存在/无效码/未备料/缺料/目标状态非法/无写权限/同幂等键。
- P0-4 不实现 node consumer（P0-5）；不连接生产 ERP；写操作仅在测试库/显式授权下。

#### 5.11.4 3 个待 Human 确认点（阻塞 P0-7 生产写）

| # | 问题 | 建议默认 | 设计影响 |
|---|---|---|---|
| Q1 | “生产订单”= 工单 `sfb_file(sfb01)`，还是另有订单表作为父对象？ | M1 以 `WorkOrder(sfb)` 为主对象；订单仅 `sourceOrderNo(sfb22)` 关联 | ObjectType/Relation；若另建 `Order`，P0-3 fixture 与 P0-4 Manifest 需加对象 |
| Q2 | “可开工”的目标 `sfb04` 值？ | 候选 3=已发放(料表已列印)/4=已发料；M1 白名单可配置，待指定 | Action 目标状态白名单/Rule 前置；写操作验收 |
| Q3 | 库存可用口径？ | `img_file SUM(img10) WHERE img23='Y'`；是否扣 `ima27` 安全库存、仅 `img24` MRP 仓待定 | `query_inventory_availability` 工具口径/Unit test；不一致会导致齐套误判 |

> 在 Q1~Q3 确认前：P0-7 只做**测试环境/只读/写白名单可配置**验证；不得写生产 ERP，不把场景结论当生产验收。

---

## 6. 权限模型

### 6.1 四层职责

| 层 | 归属 | 回答的问题 | 主体/资源 | 生命周期 | 存储/强制点 |
|---|---|---|---|---|---|
| **AssetPermission** | ASSET | 谁可以查看/编辑/维护/发布这个资产？ | 用户/团队/角色/租户 × Asset/Version | 持久（授权关系） | 新增 `asset_permission`（M1 最小）；Asset API 强制；`asset_version.acl` 作为版本 ACL 快照继续保留 |
| **Grant** | MKT | 哪个用户/组织/租户获得了哪个产品的使用权？ | 用户/组织/租户 × Listing/Release | 持久（业务授权关系，可撤销） | `market_grant`；MKT API；Grant 激活后才触发 Assignment |
| **Approval** | SEC | 审批人是否批准了这次申请/发布/高风险动作？ | 审批人/审批组 × 申请载荷 | 一次性事实（可重放校验 nonce/payloadHash） | `approval/approvals/approval_decisions`；SEC API；不转化为长期权限 |
| **PolicyDecision** | SEC（PDP/PEP） | 这次具体访问/工具调用是否允许？ | Principal × Resource/Action/Environment | 逐次（可短缓存） | `pdp.ts`/`pep.ts`/`authorization_decisions`；路由与工具执行边界 |

### 6.2 边界规则（必须测试）

1. **AssetPermission ≠ Grant**：能编辑资产不等于能使用产品；Grant 有效不等于能编辑资产。
2. **Grant ≠ PolicyDecision**：有 Grant 只代表“有产品使用权”，具体工具/数据访问仍需 PDP/PEP；Grant 不能绕过 PEP。
3. **Approval ≠ Grant/Permission**：审批通过只产生“本次批准事实”，Grant/Assignment 仍需按业务状态机激活。
4. **Ontology 注入 ≠ 数据访问授权**：Ontology 只提供语义定义；Action 的实际执行经 Tool Gateway + PDP/PEP。
5. **拒绝优先**：同一主体同时命中 ALLOW/DENY 时 DENY 优先（AssetPermission/Grant/Policy 各自域内）；跨层取“最严格”。
6. **租户隔离**：AssetPermission/Grant/Decision 都必须显式 tenant；跨租户默认拒绝。

### 6.3 最小实现（M1/P1）

- **M1**：`asset_permission` 表 + 资产读/写 API 强制（READ/EDIT/MAINTAIN/PUBLISH）；默认资产 Owner/同租户 admin 可写，其他只读；版本 ACL JSONB 仅作快照，不作为唯一判据。
- **P1**：Grant→Assignment 的联动校验（已有 Grant/Assignment 流程，补“Grant 必须 ACTIVE 且未过期”门禁）；Approval 与 Asset 发布/Release 绑定。
- **复用 PDP/PEP**：不新增第二套 PDP；工具调用统一走现有 `pdp.ts`/`pep.ts`；“资产级权限”在 ASSET API 内做，不塞进 PDP 策略表（避免策略爆炸），但资产发布等敏感动作可调用 PDP 做二次校验（P1 评估）。
- **不做**：深度 ABAC/属性策略引擎、把 Grant 当 PDP、把 Approval 当长期授权、把 AssetPermission 用于运行时数据访问。

---

## 7. 集成选型评估（只评估，不安装）

> 事实基线：`governance/package.json` 仅有 casbin/fastify/nats/pg；仓库无 RAGFlow/OpenMetadata/ContextForge/Kong/Vault/OTel 运行依赖。以下是选型建议，PoC 需单独 Task Order 与环境预算。

| 组件 | 定位 | PoC 范围（建议） | EAAGP 掌握 | 外部组件掌握 | 运维/安全成本 | 主要风险 | 建议 |
|---|---|---|---|---|---|---|---|
| **RAGFlow** | 文档解析/切片/索引/检索 | 1 个租户 × 1 数据集 × 1 文档类型；验证解析质量、检索 API、权限过滤钩子、索引 digest 可追溯 | Knowledge 资产身份/版本/权限/来源/引用；检索前/结果前授权过滤 | 解析、chunk、embedding、索引、检索 | 中高：容器/ES/向量库、模型/CPU/GPU、升级 | 多租户隔离、权限下推不足、许可证/版本锁定、中文解析质量波动 | **P1（仅当 Knowledge 进 P1）**；否则 P2 |
| **OpenMetadata** | 数据目录/血缘/术语 | 只读接入 1 个数据源元数据；验证资产 URI/术语映射、血缘 API | Agent 资产与数据资产映射、权限边界 | 元数据采集、目录、血缘、术语 | 高：OM Server + ES + DB + Kafka/摄取 | 重、OIDC/多租户复杂、与 EAAGP 资产模型重叠风险 | **P2**（先自研最小映射） |
| **ContextForge** | MCP/多协议 Gateway | 1 个 MCP server 代理；验证认证透传、工具注册、限流、审计事件 | ToolDefinition、Tool Grant、PDP/PEP 决策、审计模型 | 协议适配、连接、流量、凭证注入、限流 | 中：容器/HA、证书/secret 集成、版本升级 | 项目较新、MCP 规范演进、HA/可观测不足；不能替代 PDP | **P1 PoC（优先）**；Kong 备选 |
| **Kong** | 企业 API/AI Gateway | 1 条 API 路由 + 1 个 MCP/LLM 路由；验证 PDP 插件/外部授权、审计、限流 | 授权决策、Tool 定义、审计 | 路由、认证、限流、日志、密钥引用 | 中高：集群/DB/控制面、许可证（企业特性） | 成本高、与 ContextForge 功能重叠、双网关复杂度 | **P2（企业备选）**；不与 ContextForge 同时上 |
| **Vault** | 密钥/凭证 | 1 个 SecretRef 读取路径（KV v2）；验证节点/服务按租户取短期凭证、审计 | SecretRef 契约、引用治理、权限边界；**不存明文** | 加密存储、租赁/轮换、审计 | 中高：HA/解封/备份、策略运维 | 运维门槛、单点、与 K8s/云 KMS 选型冲突 | **P1 契约 + PoC**（只做引用与读取验证） |
| **OpenTelemetry** | Trace/Metrics/Logs | Governance/Node 埋点 OTLP；1 个 collector + 1 个后端；验证 trace 关联 requestId/sessionId/taskRunId | 业务审计模型、span 属性规范、PII 脱敏 | 采集、导出、存储、可视化 | 中：collector/后端、基数/存储成本 | 高基数、PII 泄漏、审计不能只依赖 OTel | **P1 埋点契约**；后端 P2 |

### 7.1 集成 P1/P2 建议（与 Manager §6.4 对齐）

- **P1**：ContextForge PoC（MCP 场景）+ Vault SecretRef 契约/PoC + OpenTelemetry 埋点规范；RAGFlow 仅在 Knowledge 进入 P1 时启动 PoC，且不阻塞 Ontology M1。
- **P2**：OpenMetadata（目录/血缘）、Kong（企业网关备选）、完整 OTel 后端/告警、RAGFlow 生产化（若 P1 未做）。
- **不做**：同时自研 RAG/网关/密钥/遥测；把外部引擎当资产治理系统；把 Tool Gateway 当授权决策点。

---

## 8. 与一期的兼容与迁移

### 8.1 数据迁移（expand-only）

1. **新增表/列**：`asset_type*`、`asset_artifact`、`asset_permission`、`asset_lifecycle_event`、`ontology_spec/投影`；`asset_version` 新增 `asset_type_code/type_schema_version/source_digest/compiled_digest/compiler_version`；`asset_dependencies` 新增 `target_type_code/declared_digest/relation_class`。全部 nullable/default，旧代码可忽略。
2. **类型种子**：迁移脚本插入 `asset_type`（tool/skill/ontology/knowledge/schema/context/prompt）与 `asset_type_schema`（legacy + M1）；不对现有 Asset 做内容重写。
3. **回填**：仅回填 `asset_version.asset_type_code = asset_definition.kind`（可空/幂等），`type_schema_version` 对旧资产留 NULL（按 legacy 处理）；`ontology_spec` 只对**新冻结**的 M1 版本写入；旧 OWL 资产保持原 schema JSON，按 `eaagp.ontology.owl/v0` 只读。
4. **索引**：新增索引使用 `CREATE INDEX IF NOT EXISTS`；大表生产建索引需评估锁/并发（`CONCURRENTLY` 由 DBA 评估）。
5. **回滚**：新表/列保留；回滚只回退应用版本/禁用 flags；不删列/表；旧代码不看新字段。
6. **数据校验**：迁移后跑 `asset_definition/asset_version` 计数、digest 抽样、依赖边抽样；不修改历史 digest。

### 8.2 API/Manifest 版本策略

- **API**：现有 `/api/v1` 只做 additive（新增字段/端点）；不改变现有响应语义。需要 breaking 时另起 `/api/v2`，v1 至少保留一个二期周期。
- **Type Schema**：`asset_type_schema(schema_version)` 并存；冻结时必须显式 `schemaVersion`；未知版本 422 `ASSET_TYPE_SCHEMA_UNSUPPORTED`。
- **SessionManifest**：一期 `eaagp.session-manifest/v1` 的 `ENTRY_TYPES` 是严格集合；新增 `ONTOLOGY` 对旧节点是 breaking。建议顺序：
  1. 节点升级并上报 `supportedEntryTypes`（能力握手，节点注册/ready 上报均可扩展）；
  2. Governance 只对支持 ONTOLOGY 的节点下发含 ONTOLOGY 的 Manifest；
  3. 若节点无法升级，再引入 `v2`，双版本读取（旧节点只收到 v1 子集）。
- **ReleaseManifest**：同理；`issueReleaseManifest` 的 entry 映射加 `ontologies`；Release 的 `schemaVersion` 保持 v1 直到需要 v2；新 entry 对旧消费者必须可忽略或拒绝有明确错误。
- **Capability gate 默认**：`manifest.entryTypes` 维度，节点注册/心跳上报；Governance 在生成 SessionManifest 前校验目标节点能力，不满足则**不生成**含该 type 的 Manifest（返回明确 422/降级），不得让旧节点 LOAD 失败后才发现。

### 8.3 对 E3-7/C2/OBS 现有契约的影响

| 契约/模块 | 影响 | 处理 |
|---|---|---|
| E3-7 `session-artifact-content.md` | AC-INV-01 目前“只有 SKILL 走 ARTIFACT”；新增 ONTOLOGY ARTIFACT，需扩展内容生成/校验/响应元数据 | 新增 ONTOLOGY 分支；`digest=compiledDigest`；更新契约 AC-INV-01/§3；保留 SKILL 行为不变 |
| E3-7 `session-artifact`/ReleaseManifest | 新增 ONTOLOGY entry 映射；BuildArtifact 闭包需包含 Ontology | `USAGE_TYPE_TO_ENTRY` + `collectManifestEntries` 扩展；ReleaseManifest entry 校验/签名保持 |
| C2 Lease | **无影响**：Ontology 交付发生在 Lease 有效/Session 装载阶段；不改变 C2 状态机/错误码 | 不改 `market_lease`/`task_run_lease_binding`；load 超时纳入现有 Ready 超时预算，不新增 lease 语义 |
| OBS `session-observability.md` | 第 6 类 loadReport/装载证据目前以 SKILL 为主；需展示 ONTOLOGY 的 version/digest/schemaVersion | 建议新增 `ontologyLoad` 或把 `skillLoad` 泛化为 `assetLoad`（additive）；`null+reason` 不 500；更新 9 类矩阵/字段来源/变更记录 |
| `asset.schema.json` | kind enum 与代码实际漂移；V2 后以 `asset_type` registry 为 SoT | 文档 schema 升级/弃用旧 enum；保留兼容读取 |
| `docs/contracts/asset-evaluation-closure.md` | Evaluator 注册化后闭包 checks 增加 evaluator set/版本 | 扩展契约，不改变一期 closure 字段语义 |

### 8.4 回滚

- **开关**：`ASSET_TYPE_REGISTRY_MODE=off|shadow|on`、`ONTOLOGY_M1_ENABLED`、`MANIFEST_ENTRY_CAPABILITY_GATE`。默认 `shadow`（双写校验/新入口只记录），验证后 `on`。
- **回滚路径**：关 flag → 新入口 404/旧路径恢复；已生成的 ONTOLOGY 版本/Manifest 保留但不再下发；旧节点不受影响；不执行反向 migration。
- **数据回滚**：不回写旧版本 digest；如需撤销发布，走 `DEPRECATED`/Release rollback 既有流程。

---

## 9. ADR 清单与开放问题

### 9.1 ADR（≥8，全部 proposed）

| ID | 决策 | 建议默认 | 备选/理由 | 状态 |
|---|---|---|---|---|
| ADR-P2-001 | ASSET 与 MKT 不合并；Asset 发布 ≠ Marketplace Listing | 接受 Human doc3/Manager 方向 | 合并会导致两套 Catalog/Registry；上下游关系更清晰 | proposed |
| ADR-P2-002 | Asset Model V2：统一元数据 + 类型化详情 + 有界 JSONB | 采用 | 巨型 JSONB 难查询/难演进/难权限；类型化表可控 | proposed |
| ADR-P2-003 | AssetType Registry + 多 schema version 并存 | 采用；旧 legacy 只读 | 兼容一期 OWL/其他类型；避免一次性重写 | proposed |
| ADR-P2-004 | 依赖必须精确 versionId，类型感知关系；禁止 latest | 采用；M1 只支持 exact | 可重放/可审计；兼容策略后置 | proposed |
| ADR-P2-005 | Ontology M1 = YAML + JSON Schema + Compiler + PostgreSQL；不做图数据库/Studio | 采用 | 先验证语义注入价值；图引擎成本/收益未证 | proposed |
| ADR-P2-006 | Ontology 双摘要：sourceDigest + compiledDigest；content_digest=compiled | 采用 | 来源审计与交付校验分离；compiler 版本不污染 digest | proposed |
| ADR-P2-007 | SessionManifest 新增 ONTOLOGY + ARTIFACT；用 capability gate 兼容旧节点 | 采用（默认不直接下发） | 旧节点严格枚举会拒 unknown type；v2 作为兜底 | proposed |
| ADR-P2-008 | 权限四层：AssetPermission（ASSET）/Grant（MKT）/Approval（SEC）/PolicyDecision（SEC） | 采用；M1 最小 AssetPermission | 避免把 Grant 当权限、把 Approval 当长期授权 | proposed |
| ADR-P2-009 | Knowledge 引擎集成 RAGFlow Adapter，不把 RAG 当资产治理 | 采用 Adapter 边界；PoC 后定 | 自研解析/索引成本高；需权限过滤 | proposed |
| ADR-P2-010 | Tool Gateway 用 ContextForge PoC，Kong 备选；PDP 仍在 EAAGP | 采用（P1 PoC） | 不重造网关；网关不能替代 PDP | proposed |
| ADR-P2-011 | 凭证只用 SecretRef + 企业 Vault，EAAGP 不存明文 | 采用（P1 契约） | 安全红线；一期已避免明文秘密 | proposed |
| ADR-P2-012 | 可观测性用 OpenTelemetry 埋点，审计仍以 EAAGP DB 为准 | 采用（P1 契约） | OTel 不能替代审计；避免高基数/PII | proposed |
| ADR-P2-013 | MKT 产品层基于现有 `market_listing` 演进，新增 AgentPackage/Application/Subscription，不另起重复 Listing | 采用（P2） | 一期已有 Listing/Grant；重复会双维护 | proposed |
| ADR-P2-014 | Evaluator 注册化（按 type），评估绑定 evaluator set/version | 采用 | 一期固定 checks 难扩展；绑定保证可复现 | proposed |
| ADR-P2-015 | 迁移 expand-only + feature flags + capability gate；可回滚 | 采用 | 生产安全；旧节点/旧代码兼容 | proposed |

### 9.2 开放问题（需 Human/Manager 拍板）

| # | 问题 | 建议默认 | 影响 |
|---|---|---|---|
| OQ-01 | 现有 OWL Ontology 与 M1 YAML 是否共存？ | 共存：旧 `owl/v0` 只读，新 `eaagp.ontology/v1`；不做格式转换 | 资产兼容/迁移成本 |
| OQ-02 | SessionManifest 用 v1 additive + capability gate，还是直接 v2？ | 优先 capability gate + v1；节点无法升级才 v2 | 节点升级节奏 |
| OQ-03 | M1 是否等 TaskDefinition 对象？ | 不等：M1 RolePackage 引用；TaskDefinition P2 | 范围/工期 |
| OQ-04 | Action.toolRef 是否强制绑定 Tool 精确版本？ | L2 warning、L3 error（READY 前必须闭环） | 建模体验 vs 可交付性 |
| OQ-05 | AssetPermission 强制范围？ | M1 只资产 API；不用于运行时数据访问 | 安全边界/工期 |
| OQ-06 | Knowledge 引擎选型？ | RAGFlow Adapter（PoC 后定），自研 pgvector 仅保底 | P1/P2 资源 |
| OQ-07 | MKT AgentPackage 与现有 Listing 的关系？ | 新增 AgentPackage/Release，Listing 映射到 Release；不复制资产 | 产品层模型 |
| OQ-08 | 何时引入图数据库？ | 不做；当出现 ≥3 个真实查询/推理场景且 PG 性能不达标时另立 ADR | 架构演进 |
| OQ-09 | 外部组件多租户部署模式？ | 优先共享实例 + 逻辑隔离；敏感租户可独立实例（后续） | 运维/合规 |
| OQ-10 | 编译产物存 DB 还是对象存储？ | M1 有界 JSONB；超出 1 MiB 落 `asset_artifact.storage_uri` | 成本/实现 |
| OQ-11 | 旧节点不能升级时的降级？ | 不含 ONTOLOGY 的 Manifest/Release；明确 422/降级记录 | 交付兼容 |
| OQ-12 | 是否允许 Agent 自动生成并直接冻结？ | 不允许；生成可自动，冻结/发布必须治理门禁 | 安全 |

---

## 10. 对 Manager §6 决策问题的技术侧建议（逐条）

1. **二期主线**：**A（Asset Center/V2 + Ontology M1 优先）**。MKT 产品层依赖 Asset 类型/Registry 与交付契约；先做 MKT 会产生“产品目录等资产底座”的空转。MKT 边界与对象契约可在 P0 并行做文档/ADR，代码后置。
2. **首批资产类型**：**Ontology + Tool（治理骨架，不做网关数据面）+ Knowledge（身份/版本/检索契约）**；Schema 作为 Ontology/Tool 的依赖顺势纳入；Context/Prompt 放 P1.5/P2。理由：Ontology 是语义主线，Tool/Knowledge 是动作与证据闭环的最小配套；Context/Prompt 可后置避免范围膨胀。
3. **Ontology M1 交付**：确认 **ARTIFACT + PostgreSQL**；不做图数据库/Studio/语义查询引擎。但必须补**compiled JSON + 双 digest + capability gate**，否则“注入”无法证明版本一致。
4. **集成节奏**：P1 启动 **ContextForge PoC + Vault SecretRef 契约/PoC + OTel 埋点契约**；RAGFlow 仅在 Knowledge 进入 P1 时 PoC；OpenMetadata/Kong P2。理由：网关/凭证/遥测是二期运行时必需的基础设施，但都不应替代 EAAGP 的授权/审计。
5. **MKT 归属**：**确认 AgentPackage/Release/Listing/Application/Subscription/Grant 归 MKT**；**PackageRelease 与 AgentPackageRelease 必须命名区分**。建议基于一期 `market_listing` 演进（新增 AgentPackage/Release 并让 Listing 引用 Release），不另起第二套 Listing/Asset Catalog。
6. **交易化范围**：二期只做**申请/审批/订阅关系**与 Grant 激活，**不做计费/结算**；计费涉及商业/财务系统，另立 P3。
7. **资产级权限**：实现**最小 AssetPermission（READ/EDIT/MAINTAIN/PUBLISH）**，资产 API 强制；Grant/PDP 不合并；深度 ABAC 后置。否则二期资产编辑/发布没有最小安全边界。
8. **验收底线**：同意“制造 Ontology 端到端 + 新增资产类型进入 Session 并被真实任务使用”；建议补充：负向路径（编译/校验/闭包/跨租户/无权限工具调用）、capability gate、digest 可复现、OBS 证据。仅正向 Demo 不足以证明治理闭环。

### 10.1 建议实施顺序（供 Task Order 拆分）

| 阶段 | 内容 | 出口条件 |
|---|---|---|
| P0-a | 对象边界/ADR/契约（本文件评审）＋ AssetType Registry 表/接口契约 | Human 确认方向；契约冻结 |
| P0-b | Asset Model V2 迁移（expand-only）＋ Registry/Compiler 骨架＋最小 AssetPermission | 旧资产回归；新类型可注册/校验 |
| P0-c | Ontology M1 端到端（YAML→compile→freeze→RolePackage→Build→Manifest→Node→Task） | 5.10 验收 + 负向路径 |
| P1 | Tool 治理骨架/ContextForge PoC；Knowledge 身份/RAGFlow PoC；Grant/Approval 联动；OBS/Manifest 扩展 | 各 PoC 报告 + 安全评审 |
| P2 | MKT AgentPackage/Application/Subscription；OpenMetadata/Kong；Lineage/Impact 增强 | 产品闭环 + 运营可用 |

---

## 11. 交付边界、风险与 NOT RUN

### 11.1 本文件做了什么

- 基于代码事实（一期内核）给出 V2 元模型、Registry、依赖闭包、Ontology M1 规格、权限四层、集成选型、迁移/兼容、ADR 与 Manager 决策建议。
- 明确“已实现（附代码位置）/计划/不做”，并给出可验收的 M1 正向/负向路径。

### 11.2 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 过度统一/巨型 JSONB | 查询/迁移/权限困难 | §2.5 硬规则 + 类型详情表 + 大小限制 |
| 旧 OWL 与新 YAML 冲突 | 资产语义分裂 | 双 schema version 共存；不做隐式转换；显式迁移工具（后续） |
| 旧节点不识别 ONTOLOGY | Session 装载失败 | capability gate；先升级节点；v2 兜底 |
| Ontology 被误当数据访问 | 安全越权 | 明确注入≠授权；Action 只声明；PDP/PEP + Gateway |
| 外部组件过重/锁定 | 运维成本/交付延迟 | P1 只 PoC；Adapter 隔离；不把外部引擎当治理系统 |
| AssetPermission 缺失 | 资产编辑/发布越权 | M1 最小权限；默认 owner/admin |
| 依赖 latest/漂移 | 不可重放 | 精确 versionId + BuildArtifact 闭包 + digest 校验 |

### 11.3 NOT RUN（本草案未执行，不得视为已完成）

- 未改任何代码/迁移/部署；未安装 RAGFlow/OpenMetadata/ContextForge/Kong/Vault/OTel；未跑 PoC/压测/安全测试。
- 未做 Human/Manager 方向确认；工期/人力未评估；ADR 全部 `proposed`。
- 代码行号/表结构为基线快照，实施前需重新核对；外部产品能力来自公开资料/输入文档，未做生产验证。
- 未更新任何现有契约文件；§8 的契约影响需在实施 Task Order 中逐项变更并评审。

## 附录 A：参考

- Human 思考：`.tmp/phase2-docs/doc1_Asset 设计思考.txt`、`doc2_asset推进计思考.txt`、`doc3_ASSET与MKT的定位与整体思考.txt`、`doc4_Ontology 思考.txt`
- Manager 方向：`docs/planning/EAAGP-PHASE2-方向草案-v0.1.md`
- 代码：`governance/db/migration-v31.sql`、`migration-v31-detailed.sql`、`migration-v31-studio-backends.sql`、`governance/src/asset-production.ts`、`compiler.ts`、`studio-validation.ts`、`delivery/session-manifest.ts`、`delivery/session-artifact-content.ts`、`delivery/ready-evidence.ts`、`node-agent/session-protocol.mjs`、`node-agent/session-loader.mjs`、`pdp.ts`、`pep.ts`
- 契约：`docs/contracts/session-artifact-content.md`、`session-observability.md`、`asset-evaluation-closure.md`；`docs/assets/asset.schema.json`
- ADR：`docs/adr/0001~0013`（一期）；本草案 §9 为二期候选，待评审后正式建 ADR 文件
