# P1 统一资产契约（Tool / Knowledge / Context 复用 Asset V2）

- 状态：**PROPOSED（P1-1 契约）+ P1-11 勘误 D1/D2/D4 已决议（ACCEPTED）**
- 版本：**v1.1（2026-11-25，P1-11 契约勘误）**
- 日期：2026-11-25
- 归属：ASSET（资产生产与治理）
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §2 C1、§3.1–3.2（FROZEN）；ADR-0014；ADR-0003
- 上游 P0 契约（**只读复用，不重定义**）：
  [`asset-lifecycle-events.md`](./asset-lifecycle-events.md)（生命周期/权限/审计）、
  [`phase2-ontology-contract.md`](./phase2-ontology-contract.md)（类型化内容与 Digest 先例）、
  [`phase2-ontology-artifact-delivery.md`](./phase2-ontology-artifact-delivery.md)（Manifest Entry 先例）
- 实现基线：`governance/db/migration-v36..v53`、`governance/src/{asset-lifecycle,asset-permission,asset-type-registry,asset-production,compiler}.ts`、`governance/src/assets/*`

## 版本与变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| **v1.1** | 2026-11-25 | **P1-11 契约勘误**（[决议全文](./phase2-p1-contract-errata-2026-11-25.md)）：§2.1 冻结 `skeleton:false` 正式 schema 判定；新增 §2.3 validate 目标口径（P1-10）；§5.1 `providerRef` 允许点（D1）；§7-2 重复 freeze 统一为 409（D2）；§8 增补 `ASSET_VERSION_ALREADY_EXISTS`；§9 增补 AC-CT-08～11。 |
| v1.0 | 2026-11-25 | P1-1 初版：复用清单、类型追加、扩展点、禁止项、9 项兼容检查、迁移与错误码。 |

> 本契约只回答一个问题：**Tool / Knowledge / Context 作为资产生成、版本化、校验、发布、进入构建与 Manifest 时，哪些必须复用 P0 的 Asset V2，哪些允许扩展，哪些被禁止。**
> 字段级模型分别在 [`phase2-p1-knowledge-model.md`](./phase2-p1-knowledge-model.md)、[`phase2-p1-tool-model.md`](./phase2-p1-tool-model.md)、[`phase2-p1-manifest-knowledge-context.md`](./phase2-p1-manifest-knowledge-context.md)。

## 1. 复用清单（MUST，不可另建）

| 能力 | 权威表 / 模块 | 三类资产必须复用 | 不得新建 |
|---|---|---|---|
| 逻辑身份 | `asset_definition`（`id/kind/canonical_kind/asset_type_code/tenant_id/owner/status/revision`） | ✅ 同一张表、同一 id 规则、同一租户与 owner 语义 | `knowledge_asset` / `tool_asset` / `context_asset` |
| 不可变版本 | `asset_version`（`id=<assetId>@<version>`、`version`、`content_digest`、`schema`、`deps`、`acl`、`eval_status`、`lifecycle_state`） | ✅ 版本 id 格式、`content_digest` 权威、`schema` 承载类型化内容 | 平行版本表 / 平行 digest 字段 |
| Draft / 校验 | `asset_drafts` + `POST /api/v1/asset-types/:code/validate` | ✅ 编辑态与候选态 | 各 Studio 自建 draft 表 |
| 生命周期 | `asset_lifecycle_event`（事件权威）+ `asset_version.lifecycle_state`（投影） | ✅ 七态词表与合法迁移表**逐字复用** | `INDEXED`/`ACTIVE`/`READY` 等新资产状态 |
| 最小权限 | `asset_permission`（`VIEW`/`EDIT`/`MAINTAIN`，`ALLOW`/`DENY`，显式 DENY 优先） | ✅ 资产管理权 | 用 Grant/Approval 代替资产管理权 |
| 审计链 | `asset_audit_event` + 既有 `ast.*` action 与拒绝路径 | ✅ 资产管理侧审计 | 第二套资产审计链 |
| 大对象 | `asset_artifact`（`kind ∈ SOURCE|COMPILED|INDEX_SNAPSHOT|EVAL_REPORT|PACKAGE`，内容寻址，≤16 KiB meta / ≤1 MiB inline） | ✅ Document Manifest、编译产物、索引摘要 | 文档正文/向量存 `asset_version.schema` |
| 类型注册 | `asset_type` / `asset_type_schema` / `asset_type_evaluator` / `asset_type_adapter` | ✅ 追加行、不覆盖旧版本 | 代码内硬编码类型字典（作为**唯一**权威） |
| 依赖图 | `asset_dependencies`（`source_version_id → target_version_id`，`target_type_code`、`relation_class`） | ✅ 版本级精确引用 | 各类型私有依赖表 |
| 构建/交付 | `role_package_assets` → `RolePackage` → `BuildArtifact` → `ReleaseManifest` → `SessionManifest` | ✅ 必须能被精确版本引用并进入 Manifest | 类型专属交付通道 |
| 使用记录 | `tool_invocations`（工具）、`runtime_audit_event`（知识/上下文，P1 新增） | ✅ 可追溯到 assetVersionId/digest | 无记录的“已使用”声明 |

## 2. 类型注册（P1 追加，不改 P0 行）

### 2.1 新增/追加登记

| 项 | 值 | 方式 |
|---|---|---|
| `asset_type.code='context'` | `display_name='Context Provider'`，`schema_version='eaagp.context/v1'`，`content_model='bounded_json'`，`manifest_type='CONTEXT'`，`delivery_channels=["REFERENCE"]`，`lifecycle_policy={"requiresApproval":false}`，`limits={"sourceBytes":262144,"compiledBytes":262144}` | 新行（additive migration） |
| `asset_type.code='mcp-server'` | `display_name='MCP Server'`，`schema_version='eaagp.mcp-server/v1'`，`content_model='bounded_json'`，`manifest_type=NULL`（不是可交付 Entry），`delivery_channels=[]`，`limits={"sourceBytes":262144}` | 新行 |
| `asset_type_schema('tool','eaagp.tool/v2')` | 正式 JSON Schema，`validatorId='eaagp.tool-validation/v2'`，`skeleton:false` | 追加版本 |
| `asset_type_schema('knowledge','eaagp.knowledge/v2')` | 正式 JSON Schema，`validatorId='eaagp.knowledge-validation/v2'`，`skeleton:false` | 追加版本 |
| `asset_type_schema('context','eaagp.context/v1')` | 正式 JSON Schema，`validatorId='eaagp.context-validation/v1'`，`skeleton:false` | 新类型 + 版本 |
| `asset_type_schema('mcp-server','eaagp.mcp-server/v1')` | 正式 JSON Schema，`validatorId='eaagp.mcp-server-validation/v1'`，`skeleton:false` | 新类型 + 版本 |
| `asset_type.manifest_type('knowledge')` | `'KB' → 'KNOWLEDGE'`（数据更新，见 §6 迁移） | UPDATE，条件 `manifest_type='KB'`，可回滚 |
| `asset_type_evaluator` | knowledge：`knowledge.digest/v1`、`knowledge.index-binding/v1`；context：`context.provider-contract/v1`；tool：`tool.permission-ref/v1`；mcp-server：`mcp-server.transport/v1` | 追加行 |
| `asset_type_adapter` | knowledge：`knowledge-reference`（`protocol='reference'`，`capabilities=["REFERENCE"]`）；context：`context-reference`；tool：沿用 `tool-gateway`/`tool-connector` | 追加行 |

规则：

- `schemaVersion` 必须显式且匹配 `^[a-z][a-z0-9._-]*/v[0-9]+$`，禁止 `latest`/`stable`；
- 同一 `(asset_type_code, schema_version)` 只读保留，注册后不得覆盖；**唯一例外（P1-11 D4）**：`knowledge/eaagp.knowledge/v2`、`context/eaagp.context/v1` 在 **P1 发布前**允许由 P1-10 以 additive migration 做同版本一次性收紧（`UPDATE ... WHERE validator_id=...`，迁移注释登记前值/后值）；P1 发布后恢复只读；
- 类型新版本不得让旧版本资产失效：旧 `eaagp.tool/v1` / `eaagp.knowledge/v1` 资产继续可读、可被既有 RolePackage 引用，但**不得**进入 P1 新增的 KNOWLEDGE/CONTEXT Manifest Entry（缺 provider/indexBuild 绑定）。

**正式 schema 判定（P1-11 D4 冻结）**：上表的 `skeleton:false` 是可执行要求，不是注释。`asset_type_schema` 登记行必须：

1. 顶层 `additionalProperties:false`（P1 类型只允许白名单键；未知键必须由 validate 拒绝）；
2. `required` 覆盖类型模型的全部必填字段，嵌套对象同样显式声明；
3. 带 `x-p02-skeleton:false`，且 `validator_id` 指向专用校验器；
4. 与专用校验器规则一致（knowledge：`normalizeKnowledgeContent`；context：`normalizeProviderDeclaration` + `evaluateContextProviderContract` 的结构检查）。

当前 v58 的 knowledge/context 两行仍是 `additionalProperties:true` 的宽松形态（QA MEDIUM-4），P1-10 必须纠正；validate 端点口径见 §2.3。


### 2.2 `manifest_type` 与 Entry 类型唯一映射（P1 冻结）

| `role_package_assets.usage_type` | `asset_type.manifest_type` | ReleaseManifest/SessionManifest `entry.type` | P1 delivery |
|---|---|---|---|
| `knowledge` | `KNOWLEDGE` | `KNOWLEDGE` | `REFERENCE` |
| `contexts` | `CONTEXT` | `CONTEXT` | `REFERENCE` |
| `tools` | `TOOL` | `TOOL` | `GATEWAY` / `CONNECTOR` / `CONFIG`(LOCAL) |
| `skills` | `SKILL` | `SKILL` | `ARTIFACT` |
| `ontologies` | `ONTOLOGY` | `ONTOLOGY` | `ARTIFACT` |

`KB` 与 `MEMORY` 是 P0 历史 Entry 类型，**只读兼容**：`normalizeManifestEntries` 继续接受，新构建**必须不产出**。任何 P1 新产物出现 `type=KB|MEMORY` → 校验失败 `MF_LEGACY_ENTRY_TYPE_FORBIDDEN`（新增，域内码）。

### 2.3 validate 端点目标口径（P1-10 实现）

`POST /api/v1/asset-types/{knowledge,context}/validate` 是**纯计算**入口（不落库、不写审计、不触达外部系统）：

| 项 | 要求 |
|---|---|
| 分支 | 必须进入专用校验器；不得回落到 `structuralValidate` 骨架，**不得返回 `skeleton:true`** |
| validatorId | knowledge → `eaagp.knowledge-validation/v2`；context → `eaagp.context-validation/v1`（与 `asset_type_schema.validator_id` 逐字一致） |
| 成功响应 | `{ code, schemaVersion, validatorId, valid:true, diagnostics:[], contentDigest, skeleton:false }`（类型专属 additive 字段允许） |
| 失败响应 | `422 ASSET_TYPE_CONTENT_INVALID`，`details` 含同构响应 + `valid:false` + `domainCode`（knowledge/context 域内码）+ `diagnostics[]` + `skeleton:false` |
| `contentDigest` | 必须等于 freeze 时将写入的 `content_digest`（knowledge：`computeKnowledgeContentDigest(normalizeKnowledgeContent(content))`；context：`digestContent(content)`，content 即 `eaagp.context/v1` 版本 schema） |
| 严格度 | 与 §2.1「正式 schema 判定」及专用校验器一致；未知键、缺必填、正文/chunk/secret 内联、非法 providerRef 一律 422 |
| 边界 | 只做结构与可复算校验；artifact 存在性、版本/租户/生命周期、数据库绑定仍由 freeze/evaluation/生产端负责 |

必填集合（与模型契约一致）：

- knowledge `eaagp.knowledge/v2`：`schemaVersion, description, sourceSnapshot, documentManifest, parser, chunking, acl, retrieval, required`；`documentManifest` 至少 `artifactId, artifactDigest`；
- context `eaagp.context/v1`：`schemaVersion, provider, providerRef, delivery, required, accessScope`；`provider` 至少 `providerId, providerRef, sourceKind, supportedScopes, freshnessSeconds, authRequirements, config, sections`；`delivery='REFERENCE'`。

验收用例：AC-VAL-01～05（见[勘误 D4 §4.4](./phase2-p1-contract-errata-2026-11-25.md#44-p1-10-验收用例建议编号)）。

## 3. 允许的扩展点（只此五处）

1. **类型注册行**：新增 `asset_type` / `asset_type_schema` / `asset_type_evaluator` / `asset_type_adapter`。
2. **`asset_version.schema`**：类型化内容，必须有界（≤1 MiB），只放元数据/规则/引用/digest，不放正文与大对象。
3. **`asset_artifact`**：内容寻址承载不可变大对象；必须 `digest = sha256(bytes)`（或 canonical JSON digest）且与版本记录互相绑定。
4. **`asset_dependencies`**：声明精确版本依赖；`declared_digest` 必须等于被依赖版本 `content_digest`。
5. **类型专属派生投影表**（允许新建，但受约束）：
   - MUST 外键 `asset_version(id)`，且 `(asset_version_id, <自然键>)` 唯一；
   - MUST NOT 存第二份 `content_digest` 作为发布权威（可存副本用于校验，但以 `asset_version.content_digest` 为准）；
   - MUST NOT 改变资产版本生命周期（可声明自己的子状态，如 Index Build 的 `PUBLISHED`，但不得回写 `asset_version.lifecycle_state`）；
   - P1 授权的派生表只有两张：`knowledge_index_build`（见 knowledge 契约）、`context_provider_definitions` 的扩列（见 §5）。

## 4. 禁止的独立资产体系（评审否决项）

1. 新建独立资产身份表、版本表、发布状态机（含“知识库版本表”“上下文版本表”）。
2. 用类型专属表（`knowledge_studio_snapshots`、`context_provider_definitions`、`connector`）直接作为 Manifest/Grant 的版本权威。
3. 绕过 `content_digest`：以 `updated_at`、`revision`、引擎返回的 `index_version` 作为内容权威。
4. 把文档/切分/向量/索引二进制写入 `asset_version.schema`、`asset_draft.content` 的单个 JSONB 或 SessionManifest。
5. 用 `AssetPermission` 表达运行使用权，或用 `Grant`/`Subscription` 表达资产编辑权。
6. 在资产上直接存明文 endpoint/账号/secret；只能存 `secretRef`/`endpointRef`。
7. 修改 P0 已冻结的类型 schema 版本（`eaagp.tool/v1`、`eaagp.knowledge/v1`、`eaagp.ontology/v1`），只能追加新版本。

## 5. 派生投影的具体约束（P1 范围内）

### 5.1 `context_provider_definitions`（复用 + 扩列）

新增列（expand-only，可空）：

| 列 | 类型 | 约束 |
|---|---|---|
| `asset_id` | TEXT | 指向 `asset_definition(id)`，`asset_type_code='context'` |
| `asset_version_id` | TEXT | 指向 `asset_version(id)`，版本类型必须是 `eaagp.context/v1` |
| `provider_ref` | TEXT | `^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\.[0-9]+\.[0-9]+$`（P1-11 D1：name 允许点），与 Manifest Entry `providerRef` 逐字一致；独立必填、不由 provider id 派生 |
| `delivery` | TEXT | 固定 `'REFERENCE'` |

- 既有行 `asset_id IS NULL` 为历史 provider：**新 Session 禁止引用**（`CONTEXT_PROVIDER_ASSET_UNBOUND`，409），Studio describe/check-access 仍可读，便于回填。
- `provider_ref` 必须与 `asset_version_id` 绑定的 provider 声明一致；不一致 `CONTEXT_PROVIDER_REF_MISMATCH`（409）。
- `providerRef` 规则与理由见 [勘误 D1](./phase2-p1-contract-errata-2026-11-25.md#1-d1--providerref-统一口径允许点独立必填)；历史非点式 ref（如 `mfg-order-context@1.2.0`）继续合法，无需回填。

### 5.2 `knowledge_index_build`（新建，见 knowledge 契约）

只允许作为 Knowledge Version 的**构建投影**，不得产生新版本；`assetVersionId` 必填且必须 `lifecycle_state ∈ {FROZEN, EVALUATED, APPROVED, PUBLISHED}`。

## 6. 迁移与兼容

1. **只追加、不覆盖**：P1 的类型/schema/适配器登记走新 migration（建议 `migration-v58-phase2-p1-assets.sql`），不修改 `migration-v53`。
2. **回填**：
   - `asset_type.manifest_type`：`UPDATE asset_type SET manifest_type='KNOWLEDGE', updated_at=now() WHERE code='knowledge' AND manifest_type='KB'`（幂等；回滚反向更新）。
   - `context_provider_definitions.asset_id/asset_version_id`：由 P1-4 的迁移脚本按 provider id 建立 `context` 资产后回填；回填前保持可空 + fail-closed。
3. **旧资产兼容**：
   - `eaagp.tool/v1` 资产可继续被既有 RolePackage 引用与运行（Entry `type=TOOL`，行为不变）；
   - `eaagp.knowledge/v1`（P0 骨架）资产**不得**进入 KNOWLEDGE Entry；必须升级为 `eaagp.knowledge/v2` 新版本后才可被 Manifest 引用；
   - `KB`/`MEMORY` 历史 Manifest 可被 `verifySessionManifest` 读取（兼容），但重编译会产出 `KNOWLEDGE`/`CONTEXT`。
4. **回滚**：停用 P1 路由与开关后，删除两张派生表/新列即可；已发布 Manifest 保持历史可验签（不删历史）。

## 7. 横向验收：Asset Contract Compatibility 9 项（可执行检查）

对 Tool / Knowledge / Context（Context = Provider）逐一执行。每项必须留下可复核证据（行 id、digest、API 响应）。

| # | 检查 | 通过判据（Tool） | 通过判据（Knowledge） | 通过判据（Context/Provider） |
|---|---|---|---|---|
| 1 | Asset 创建 | `asset_definition` 行，`asset_type_code='tool'`，租户/owner 正确 | `asset_type_code='knowledge'` | `asset_type_code='context'` |
| 2 | 不可变版本 | `asset_version.id=<assetId>@<ver>`；**重复 freeze（同内容或异内容）→ 409 `ASSET_VERSION_ALREADY_EXISTS`，不覆盖、不返回既有版本**（P1-11 D2） | 同左；`type_schema_version='eaagp.knowledge/v2'` | 同左；`type_schema_version='eaagp.context/v1'` |
| 3 | 明确 Digest | `content_digest` 可复算（§tool 契约 digest 规则） | `content_digest` 由 §knowledge digest 规则复算，`documentManifestDigest` 与 artifact 一致 | `content_digest` 由 provider 声明 canonical JSON 复算 |
| 4 | RolePackage 引用 | `role_package_assets(usage_type='tools', asset_version_id)` 精确版本 | `usage_type='knowledge'` | `usage_type='contexts'` |
| 5 | BuildArtifact 固定 | `collectManifestEntries` 产出 `TOOL` Entry，含 `schemaDigest`/`runtimeToolName` | 产出 `KNOWLEDGE` Entry，含 `indexBuildId`/`providerRef` | 产出 `CONTEXT` Entry，`indexBuildId=null` |
| 6 | 进入 SessionManifest | Entry 在 SessionManifest `entries[]` 且签名覆盖 | 同左，`delivery='REFERENCE'` | 同左 |
| 7 | Runtime 加载/解析 | 节点注册 MCP 工具并经 `permission-pep` 解析为 `mcp__<server>__*` | 节点注册 provider 引用，Agent 经 Runtime Resolve 检索 | 节点注册 provider 引用，Agent 经 Runtime Resolve 解析 |
| 8 | 经过权限检查 | PDP `action=permissionRef` + Tool Gateway PEP；拒绝有 Decision 行 | PDP `knowledge.retrieve`；拒绝 `KNOWLEDGE_ACCESS_DENIED` + Decision 行 | PDP `context.resolve`；拒绝 `CONTEXT_RESOLVE_DENIED` |
| 9 | 使用记录 | `tool_invocations` 1 行（含 `tool_version_id`、`authz_decision_id`） | `runtime_audit_event` 1 行（含 `assetVersionId/indexBuildId/digest/sourceRefs`） | `runtime_audit_event` 1 行（含 `contextHash/providerRef`） |

判定规则：9 项全过为该类型 PASS；任一项 NOT RUN 必须显式标注，不得用「mock 通过」替代真机验收。

## 8. 错误码（域内新增，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `ASSET_TYPE_SCHEMA_NOT_REGISTERED` | 422 | 版本声明的 `type_schema_version` 不在注册表 |
| `ASSET_TYPE_CONTENT_MODEL_VIOLATION` | 422 | `content_model='typed'` 却写入未声明字段 |
| `ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED` | 409 | 旧骨架 schema（如 `eaagp.knowledge/v1`）资产被 P1 KNOWLEDGE/CONTEXT Entry 或知识构建引用；`eaagp.tool/v1` 仅经 v2 迁移后可进新构建 |
| `ASSET_DERIVED_ROW_VERSION_MISMATCH` | 409 | 派生投影引用的 `asset_version_id` 不存在或租户不符 |
| `ASSET_CONTENT_TOO_LARGE` | 422 | `schema` 或 artifact 超过类型 `limits` |
| `ASSET_VERSION_ALREADY_EXISTS` | 409 | `assetId@version` 已存在；同内容/异内容均拒绝（不可变；不覆盖、不返回既有版本）。P0-3 冻结先例，P1-11 D2 统一 |

复用既有：`ASSET_TYPE_CONTENT_INVALID`、`ASSET_TYPE_SCHEMA_VERSION_UNKNOWN`、`ASSET_LIFECYCLE_TRANSITION_INVALID`、`ASSET_VERSION_DEPRECATED`、`ASSET_EVALUATION_REQUIRED`、`ASSET_APPROVAL_REQUIRED`、`ASSET_PERMISSION_DENIED`、`ASSET_NOT_FOUND`、`ASSET_VERSION_NOT_FOUND`。

## 9. 验收用例（最小集）

- **AC-CT-01**：为 `context` 注册类型 + `eaagp.context/v1`，重复注册同版本 → `ASSET_TYPE_SCHEMA_CONFLICT`；注册 `eaagp.context/v2` 成功且 v1 不变。
- **AC-CT-02**：创建 `knowledge` 资产并 freeze 两个版本；`GET /asset-versions/:id` 返回 `type_schema_version` 与可复算 digest。
- **AC-CT-03**：用 `eaagp.knowledge/v1`（P0 骨架）资产签发 `KNOWLEDGE` Entry → 被拒（`ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED`）；升级为 `eaagp.knowledge/v2` 新版本后通过。
- **AC-CT-04**：同一知识版本创建两个 Index Build（不同引擎配置），两个 `buildSpecDigest` 不同，`asset_version.content_digest` 不变。
- **AC-CT-05**：`usage_type='knowledge'` 的 RolePackage 编译后 Entry 为 `KNOWLEDGE` + `REFERENCE`，且 `KB` 不再出现。
- **AC-CT-06**：`context_provider_definitions` 中 `asset_id IS NULL` 的 provider 被 Session 引用 → 409 `CONTEXT_PROVIDER_ASSET_UNBOUND`，并写拒绝审计。
- **AC-CT-07**：跨租户读取 knowledge 资产版本 → 404 `ASSET_NOT_FOUND`（不泄露存在性），拒绝审计落 `ast.*` DENY。
- **AC-CT-08**（P1-11 D2）：对已存在版本用**相同内容**再次 freeze → 409 `ASSET_VERSION_ALREADY_EXISTS`；既有行 `content_digest`/字节不变；异内容同样 409。
- **AC-CT-09**（P1-11 D1）：`providerRef=cp.mfg-order-context@1.2.0` 在 context 注册/绑定、KNOWLEDGE/CONTEXT Manifest Entry、knowledge Index Build 三处均通过；`@1.2`（非三段式）仍 422。
- **AC-CT-10**（P1-11 D4）：`POST /asset-types/{knowledge,context}/validate` 合法内容 → 200 且 `skeleton:false`、`validatorId` 与注册行一致；未知键/缺必填 → 422 且 `details.domainCode` 非空；不得出现 `skeleton:true`。
- **AC-CT-11**（P1-11 D3）：未种子 policy 的 Studio `check-access`/`resolve` → 403 `CONTEXT_RESOLVE_DENIED` 且落 DENY decision；显式 policy allow 后 200；Studio PERMIT 不作为 Runtime Resolve 授权依据。

## 10. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | **v1.1（P1-11 勘误）**：§2.1 冻结正式 schema 判定（`additionalProperties:false` / 必填完整 / P1-10 同版本一次性收紧）；新增 §2.3 validate 目标口径；§5.1 providerRef 允许点（D1）；§7-2 重复 freeze 统一 409（D2）；§8 增补 `ASSET_VERSION_ALREADY_EXISTS`；§9 增补 AC-CT-08～11。 |
| 2026-11-25 | P1-1 初版：复用清单、类型追加、扩展点、禁止项、9 项兼容检查、迁移与错误码。 |
