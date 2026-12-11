# EAAGP-001 数字资产中心目标架构设计包

- 状态：**OPTIMIZED**，待 Human／Manager／Full-stack 评审
- 基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 需求范围：REQ-AST-001～009
- 设计性质：增量详细设计，不含生产代码或 Migration 实施
- 输入：[现状矩阵](current-state-matrix.md)、[差距分析](gap-analysis.md)
- 下游：[实施切片](implementation-slices.md)、[验收计划](acceptance-plan.md)、[ADR 与跨域契约草案](adr-contract-drafts.md)
- 优化变更：见 [design-optimization-report.md](design-optimization-report.md)

## 1. 设计目标与边界

### 1.1 目标

1. 在现有 Governance 模块化单体和 Console 平台工作区上增量形成统一数字资产中心。
2. 以不可变 AssetVersion 为消费单元，以 AssetDefinition 为身份单元，以显式授权为跨租户边界。
3. 将目录、冻结、专业详情、Variant、依赖影响、候选资产纳入同一权限、审计和证据模型。
4. 为 EAAGP-002 提供可复现消费契约，为 EAAGP-003 提供明确 PEP 调用点和审计属性。
5. 保持旧服务在 expand／backfill 期间可读写或可降级，避免一次性破坏性切换。

### 1.2 非目标

- 不重建独立资产微服务，不替换现有 RolePackage、Artifact、Release、Assignment 主实现。
- 不实现 EAAGP-003 的完整 PDP，不在资产模块另造一套角色引擎。
- 不让影响分析自动升级，不让 Connector 发现或 Modeling 候选直接改生产资产。
- 不在本设计包中声明性能达标、动态测试通过、QA／Manager／Human 验收通过。

### 1.3 设计假设

- EAAGP-003 将提供服务端 PDP／PEP 适配器；本包定义调用契约，不假设其已实现。
- EAAGP-002 将保留精确 AssetVersion 引用，并在组包及后续生产消费点再次授权。
- 现有 `asset-production`、`domain-studios`、Compiler 和 Console 工作区可增量复用。
- 所有新增表、列和 API 字段均需经独立开发 Task ID 和 Migration 评审后实施。

### 1.4 端到端主线走查

以下主线将创建→编辑→冲突→冻结→依赖闭包→Variant 物化→岗位消费→deprecated→历史引用串成一条连续链路，使页面、API、对象、权限、审计和时序一一对应。

#### 主线场景：Skill 资产从草稿到废弃

```text
阶段 1：创建 Draft
  用户（Publisher）→ Console 资产工作区 → POST /assets
  → 服务端创建 AssetDefinition + AssetDraft（revision=1）
  → 审计事件：ast.definition.create + ast.draft.create
  → 页面：资产详情页 Overview 页签，显示 Draft 状态和 revision

阶段 2：编辑 Draft 与 revision 冲突
  用户 A 和 B 同时打开 Draft 编辑
  → 用户 A 先提交 PATCH /assets/{id} If-Match: revision=1 → 成功，revision=2
  → 用户 B 提交 PATCH /assets/{id} If-Match: revision=1 → 409 ASSET_REVISION_CONFLICT
  → 用户 B 重取最新 Draft（revision=2），合并后重新提交 → 成功，revision=3
  → 页面：冲突提示框显示 expectedRevision 和重取按钮

阶段 3：冻结 AssetVersion
  用户 A 提交 POST /assets/{id}/freeze draftRevision=3 Idempotency-Key=K1
  → 事务内：
    a. PEP 校验 ast.version.freeze 权限 → Decision(effect=PERMIT, decisionId=dec_001)
    b. 比较 draftRevision=3 → 匹配
    c. 规范化内容 → canonicalContent
    d. 计算 contentDigest = SHA-256(canonicalContent)
    e. 秘密扫描 → 无命中
    f. 专业校验（Skill validator v1）→ 通过
    g. 创建 AssetVersion（version=1, lifecycleStatus=ACTIVE）
    h. 创建 AssetVersionContent（frozen，触发器保护）
    i. 写审计事件：ast.version.freeze
  → 返回 {versionId: "av_001", contentDigest: "sha256:...", lifecycleStatus: "ACTIVE"}
  → 页面：版本页签新增 v1，显示 digest 和冻结时间

阶段 4：依赖闭包计算
  该 Skill 依赖 Schema aver_schema_001 和 Tool aver_tool_003
  → PUT /asset-versions/av_001/dependencies 写入两条 AssetDependency（relationType=hard）
  → GET /asset-versions/av_001/dependency-graph 返回：
    {nodes: [av_001, aver_schema_001, aver_tool_003],
     edges: [{source: av_001, target: aver_schema_001, type: "hard"}, ...],
     closureDigest: "sha256:...",
     partial: false, truncated: false}
  → 闭包 digest = SHA-256(规范化节点+边集合)
  → 页面：依赖图页签显示 3 节点 2 边，可点击查看每个节点详情

阶段 5：Variant 物化
  租户 B 希望为该 Skill 创建本地化变体
  → POST /asset-versions/av_001/variants {kind: "skill", overlay: {body: "中文版本"}}
  → 创建 AssetVariant（parentVersionId=av_001, revision=1）
  → POST /variants/{varId}/materializations {materializerVersion: "mat-v1"}
  → 物化键 = SHA-256(tenantB + parentDigest + variantRevision=1 + overlay + rules + mat-v1)
  → 事务内创建新 AssetVersion av_002（lifecycleStatus=ACTIVE）
  → 自动写入 derived 依赖边：av_002 → av_001
  → 返回 {outputVersionId: "av_002", reusedExistingResult: false}
  → 页面：Variant 页签显示物化结果和 derived 依赖

阶段 6：岗位消费（RolePackage 组包）
  EAAGP-002 RolePackage Service 创建包含 av_001 和 av_002 的岗位
  → 调用 Asset Service 的组包前置检查接口：
    POST /asset-versions/batch-consume-check
    {versionIds: ["av_001", "av_002"], consumerContext: {rolePackageId: "rp_001"}}
  → 服务端逐版本校验：
    a. lifecycleStatus = ACTIVE → 通过
    b. 评估证据有效 → 通过
    c. 依赖闭包完整且 digest 匹配 → 通过
    d. consume PEP：
       - av_001：同租户 → 允许
       - av_002：跨租户 → 检查 ShareGrant → 有效 consume 授权 → 允许
    e. 无 deprecated → 通过
  → 返回 {allowed: true, closureSnapshot: {dependencyDigest: "sha256:...", ...}}
  → RolePackage 冻结 packageDigest，绑定精确版本和闭包 digest
  → 审计：逐版本写入 ast.version.consume 决策（含 decisionId 列表）

阶段 7：版本 deprecated
  发现 av_001 有安全问题，创建 av_003 替代
  → POST /asset-versions/av_001/deprecate
    {reason: "SECURITY_VULNERABILITY", replacedByVersionId: "av_003"}
  → 事务内：
    a. 校验 av_003 属于同一 asset 且已冻结
    b. 更新 av_001.lifecycleStatus = "DEPRECATED"
    c. 写审计：ast.version.deprecate
  → 新的 consume 检查拒绝 av_001：ASSET_VERSION_DEPRECATED
  → 已存在的 RolePackage rp_001 引用保持不变（历史可复现）
  → 页面：版本页签 av_001 显示 Deprecated 标记和替代版本链接

阶段 8：历史引用追踪
  → GET /asset-versions/av_001/references 返回：
    {references: [
      {type: "role_package", id: "rp_001", pinnedAt: "2026-11-01T..."},
      {type: "artifact", id: "art_001", pinnedAt: "2026-11-01T..."}
    ], deprecatedButReferenced: true}
  → 页面：References 页签显示引用列表和 deprecated 状态
  → 用户可决定是否需要强制迁移（Human 决策项）
```

#### 主线对应的数据流

```text
AssetDefinition ──1:N──> AssetDraft ──freeze──> AssetVersion ──1:1──> AssetVersionContent
                                                    │
                                                    ├──1:N──> AssetDependency (hard/weak/derived)
                                                    ├──1:N──> AssetVariant (parentVersionId)
                                                    ├──1:N──> ShareGrant (versionId, actions)
                                                    ├──1:N──> AssetEvaluation (追加式)
                                                    ├──1:N──> AssetAuditEvent
                                                    └──N:1──> DependencyClosure (ownerVersionId)
```

#### 主线对应的权限调用点

| 阶段 | Action（统一命名） | PEP 调用位置 | 拒绝行为 |
|---|---|---|---|
| 创建 Draft | `ast.definition.create` + `ast.draft.create` | API Interface → Command Service | 403，不创建任何对象 |
| 编辑 Draft | `ast.draft.update` | API Interface → Command Service | 403，revision 不变 |
| 冻结 | `ast.version.freeze` | freeze 事务第一步 | 403，事务回滚 |
| 依赖写入 | `ast.dependency.update` | PUT dependencies 入口 | 403，边不写入 |
| 依赖图读取 | `ast.dependency.readgraph` | GET dependency-graph 入口 | 403 或 404（防泄露） |
| Variant 创建 | `ast.variant.create` | POST variants 入口 | 403，Variant 不创建 |
| 物化 | `ast.variant.materialize` | POST materializations 入口 | 403，无新版本 |
| 消费检查 | `ast.version.consume` | batch-consume-check 逐版本 | 403，组包失败 |
| Deprecated | `ast.version.deprecate` | POST deprecate 入口 | 403，状态不变 |
| 引用查询 | `ast.version.readreferences` | GET references 入口 | 403 或安全子集 |

## 2. 方案比较与推荐

| 方案 | 优点 | 缺点／风险 | 结论 |
| --- | --- | --- | --- |
| A. 新建资产微服务并重写目录 | 边界独立、可单独扩展 | 与现有版本、组包、Studio、审计重复；迁移和分布式一致性成本高 | 不推荐 |
| B. 仅在现有路由补字段和前端页面 | 短期改动少 | 无法解决 PEP、不可变数据库约束、专业对象和证据模型 | 不推荐 |
| C. 在模块化单体内分域扩展对象、服务和 UI | 复用现有事务与消费链；可按闭环切片；兼容旧接口 | 共享文件需串行集成；需严格控制模块依赖 | **推荐** |
| D. 新建独立专业 Schema／本体引擎，资产仅存链接 | 专业能力可独立演进 | 当前规模下运维与一致性复杂，跨服务权限证据难闭合 | 未来可选，非本阶段 |

推荐 C：保留 `governance/src/v1.ts` 作为版本化入口，将专业逻辑放入资产模块内清晰 service；Console 复用现有工作区和共享 API 类型。数据库仍由 Governance 统一 Migration 管理。

## 3. 总体逻辑架构

```text
Console 资产工作区
  ├─ 目录／详情／版本／审计
  ├─ Tool／Connector／Schema／Ontology Studio
  ├─ Variant／依赖图／影响分析
  └─ Candidate 评审与证据
             │ 版本化 API、统一错误、requestId、游标
             ▼
Governance v1 Asset Interface
  ├─ Identity context（只信服务端认证上下文构建的 Principal：kind／subjectId／tenantIds／selectedTenantId）
  ├─ Asset PEP adapter ───────────────► EAAGP-003 PDP
  ├─ Command service                  ▲ decisionId／policyVersion
  │   ├─ Draft／Freeze／Lifecycle
  │   ├─ Variant／Materialize
  │   ├─ Schema／Ontology validation
  │   └─ Candidate hand-off
  ├─ Query service
  │   ├─ 授权目录与详情
  │   ├─ 授权依赖图
  │   └─ 只读影响分析
  ├─ Evidence／Audit service
  └─ EAAGP-002 consumption contract ─► RolePackage 等消费者
             │
             ▼
PostgreSQL
  身份／不可变内容／生命周期投影／专业详情／授权共享／
  依赖边／评审与验证证据／分析快照／幂等／审计
```

### 模块依赖规则

1. Interface 负责协议、身份上下文和错误映射，不承载专业规则。
2. Command service 负责事务、revision、状态机和数据库不变量调用。
3. Query service 不得通过“先读全量再前端隐藏”实现授权；过滤应下推查询，图遍历每一跳都需可见性约束。
4. PEP adapter 是唯一授权入口；业务代码不得自行解释角色字符串替代 decision。
5. 专业 validator 必须纯函数化、版本化，相同输入和 validatorVersion 返回可复验结果。
6. Audit／Evidence 与业务同事务写入关键决定；异步分析以 analysisId 关联，不修改资产内容。

## 4. 核心对象模型

以下均为 **proposed 逻辑模型**，字段类型可在 Migration 设计中映射为现有 PostgreSQL 类型；正式命名以批准 ADR 为准。

### 4.1 身份、版本、内容与幂等

| 对象 | 关键字段 | 核心约束／用途 |
| --- | --- | --- |
| AssetDefinition | id、tenantId、canonicalKind、name、slug、ownerId、tags、source、license、definitionStatus、revision | 身份与目录元数据；`(tenantId, canonicalKind, slug)` 唯一；kind 入站规范化 |
| AssetDraft | id、assetId、baseVersionId、workingContent、revision、updatedBy、updatedAt | 乐观锁；一个资产可有受控草稿；只有 Draft 可改内容 |
| AssetVersion | id、assetId、version、tenantId、contentDigest、lifecycleStatus、deprecatedAt／By／Reason、replacedByVersionId、createdAt／By | 版本身份和可变生命周期投影；`(assetId, version)` 唯一；内容不可在此随意改 |
| AssetVersionContent | versionId、canonicalContent、contentDigest、contentMediaType、frozenAt、freezeInputDigest | 冻结后 UPDATE／DELETE 均被数据库触发器拒绝；digest 与 canonicalContent 对应 |
| AssetEvaluation | id、versionId、evaluationType、status、validatorVersion、evidenceDigest、createdAt、supersedesId | 追加式评估投影；内容／风险变化可使旧评估失效，不回写 frozen content |
| IdempotencyRecord | tenantId、actorKind、actorId、method、routeTemplate、idempotencyKey、requestHash、responseStatus、responseBodyRef、resourceId、createdAt | 六段唯一键 `(tenantId, actorKind, actorId, method, routeTemplate, idempotencyKey)`；requestHash 独立计算不参与唯一键；同键同载荷返回首结果，不同载荷 409；routeTemplate 取自服务端路由表（不含真实 ID）；旧四段键记录隔离不回写 |
| AssetAuditEvent | id、principal（kind／subjectId／tenantIds／selectedTenantId）、action、objectType／Id、requestId、decisionId、effect（PERMIT／DENY）、reasonCode、policyVersion、revision、digest、metadata、createdAt | 追加式；PERMIT／DENY 均记录；身份一律取服务端 Principal，不接受请求体自报；metadata 不含秘密和敏感原文 |

**不变量 I-01**：消费者引用的 `versionId` 必须唯一对应一个 `contentDigest`，且 frozen content 不可变。

**不变量 I-02**：Definition deprecated 与 Version deprecated 分离；版本废弃不改写历史 RolePackage／Artifact／Release／Assignment。

**不变量 I-03**：任何冻结、物化、组包前置检查都不能只依赖前端传入的 tenant 或目录可见性。

### 4.2 共享与依赖

| 对象 | 关键字段 | 核心约束／用途 |
| --- | --- | --- |
| AssetShareGrant | id、versionId、ownerTenantId、granteeTenantId／SubjectId、actions、expiresAt、revokedAt／By、createdBy、revision | 显式版本级授权；actions 仅允许 Human 批准的 read 类（ast.version.read／ast.content.read），禁止 consume／export／write（H-SEC-02／2026-11-09）；最长 90 天；不可再共享；撤权下一请求生效 |
| AssetDependency | id、sourceVersionId、targetVersionId、relationType、sourcePath、required、createdBy、createdAt | source／target 外键；target 精确版本；relationType∈hard／weak／derived；环策略按类型执行 |
| DependencyClosure | ownerVersionId、closureDigest、nodes、edges、algorithmVersion、createdAt | 可复验闭包证据；只保存调用者有权看到或经批准的摘要投影 |
| ImpactAnalysis | analysisId、rootVersionId、requester、snapshotAt、dependencySnapshotDigest、status、partial、truncated、algorithmVersion、createdAt | 只读分析主记录；状态含 queued／running／succeeded／failed |
| ImpactAnalysisItem | analysisId、affectedType／Id、relationDepth、directness、runtimePath、compatibilityEvidenceId、suggestedAction、visibility | 只包含授权范围内影响；无权对象计数也只能按批准策略聚合 |

**不变量 I-04**：跨租户唯一方式是有效 ShareGrant；共享不传递、不隐式赋予编辑、冻结、废弃、再共享或敏感原文权限。

**不变量 I-05**：影响分析的 partial／truncated 为 true 时，API／UI 不得显示“无其他影响”或“全部安全”。

### 4.3 Tool／Connector

| 对象 | 关键字段 | 核心约束／用途 |
| --- | --- | --- |
| ToolAssetDetails | versionId、runtimeToolName、runtimeBinding、inputSchemaVersionId、outputSchemaVersionId、riskLevel、sideEffectClass | 运行绑定和 Schema 均为精确版本；风险变更触发评估失效 |
| ConnectorAssetDetails | versionId、connectorType、endpointRef、secretRef、dataScopes、healthPolicy、owner | 不存秘密原文；endpointRef 与 secretRef 分开授权 |
| ConnectorHealthSnapshot | id、connectorVersionId、checkedAt、layer、status、latencyMs、errorCode、evidenceRef | 分层健康：配置、连通、认证、能力、真实调用；不在目录同步请求中执行危险调用 |
| ConnectorDiscoveryRun | id、connectorVersionId、discoveredAt、sourceDigest、status、proposalCount | 发现结果只读保存，不直接覆盖资产 |
| ConnectorChangeProposal | id、discoveryRunId、path、beforeDigest、afterDigest、riskDelta、compatibilityResult、reviewStatus | 人工采纳后创建新 Draft；不兼容或风险提升需重评 |

### 4.4 Schema 与本体

| 对象 | 关键字段 | 核心约束／用途 |
| --- | --- | --- |
| SchemaAssetDetails | versionId、schemaDialect、rootUri、validatorVersion、sourceFormat | 标识方言和验证器，避免“简化子集”被误认为完整规范 |
| SchemaImport | id、schemaVersionId、importUri、targetSchemaVersionId、resolvedDigest | import 必须解析到精确版本和 digest |
| SchemaValidation | id、subjectVersionId、candidateVersionId、usageDirection、compatibilityMode、result、pathDiff、importClosureDigest、validatorVersion、createdAt | 机器可读兼容证据；pathDiff 含 path、changeType、before／after 摘要和原因 |
| SchemaFieldBinding | id、schemaVersionId、sourcePath、termVersionId、bindingStatus、createdBy、createdAt | 精确字段路径＋精确术语版本；术语废弃不删除历史绑定 |
| OntologyAssetDetails | versionId、baseUri、ontologyDialect、validatorVersion | baseUri 稳定，版本 URI 与稳定 URI 分离 |
| OntologyTerm | id、ontologyVersionId、stableUri、termVersionId、label、definition、status、replacedByTermVersionId | 同版本内 stableUri 唯一；deprecated 必须给有效替代或批准例外 |
| OntologyRelation | id、ontologyVersionId、relationUri、domainTermVersionId、rangeTermVersionId、cardinality、constraints | 保存 domain／range／基数等机器可校验约束 |
| OntologyMapping | id、sourceRef、targetTermVersionId、mappingType、status、revision、createdBy | draft／approved／rejected／deprecated；只有 approved 可供生产硬引用 |
| OntologyImport | id、ontologyVersionId、importUri、targetOntologyVersionId、resolvedDigest | 精确版本闭包、循环路径和摘要 |

**不变量 I-06**：自动候选、未审批 mapping、Connector proposal 只能形成建议或弱关系，不得成为生产 hard dependency。

### 4.5 Variant 与确定性物化

| 对象 | 关键字段 | 核心约束／用途 |
| --- | --- | --- |
| AssetVariant | id、assetId、parentVersionId、kind、overlay、mergeRules、revision、status、baseParentDigest | parent 必须属于同一 asset；kind 限 Skill／Prompt／批准的业务规则／稳定上下文 |
| VariantRevision | id、variantId、revision、overlay、mergeRules、parentVersionId、changeType、baseRevision、createdBy | 追加式变更；rebase 也是显式 revision，不覆盖历史 |
| VariantConflict | id、variantId、revision、path、baseValueDigest、parentValueDigest、overlayValueDigest、resolutionStatus | 结构化三方冲突；不返回无权字段原文 |
| Materialization | id、tenantId、materializationKey、parentDigest、variantRevision、canonicalOverlayDigest、mergeRulesDigest、materializerVersion、outputVersionId | 唯一键保证同输入返回同输出；不同 materializerVersion 形成新输入 |

**物化键**：规范化 `(tenantId, parentDigest, variantRevision, canonicalOverlay, mergeRules, materializerVersion)` 的 SHA-256。同一键并发请求返回同一 `outputVersionId`；不得仅比较最终 contentDigest 后留下重复 Materialization 记录。

### 4.6 TaskRun Candidate

| 对象 | 关键字段 | 核心约束／用途 |
| --- | --- | --- |
| AssetCandidate | id、tenantId、sourceTaskRunId、sourceDigest、candidateKind、status、revision、createdBy | sourceTaskRunId＋sourceDigest＋candidateKind 幂等；来源只读快照 |
| CandidateTransformation | id、candidateId、type、inputDigest、outputDigest、rulesetVersion、createdBy | type∈sanitize／generalize；保留证据不保留不必要的秘密原文 |
| CandidateReview | id、candidateId、candidateRevision、decision、reason、reviewerId、createdAt | 追加式；基于明确 revision，拒绝丢失更新 |
| CandidateRegressionEvidence | id、candidateId、suiteId、suiteDigest、result、evidenceRef、environmentClass、createdAt | E0／E1／E2 明示；模拟结果不可标为真实系统通过 |
| CandidateHandoff | id、candidateId、assetDraftId、handoffDigest、createdAt | 全部门禁通过后仅创建普通 AssetDraft，不直接生产发布 |

### 4.7 AST Action 注册清单与旧名称映射

统一采用 `<domain>.<noun>.<verb>` 格式，动作事实源为 SEC 唯一机读注册表 `../EAAGP-003/action-registry.json`（registryId=`eaagp-action-registry-2026-11-06`，aliasVersion=`aliases-v1`）。本域不独立维护第二份注册表，下表全部为注册表中的 canonical `ast.*` Action，旧 `asset.*` 名称只作为注册表 `aliases` 中的边界别名映射存在，不进入 ShareGrant、Schema、示例和时序的权威语义。动词大小写混合的旧名（readContent／readGraph／readReferences／readDiff／bindTerm／createTerm／deprecateTerm／reviewMapping／acceptProposal）已按注册表归一为小写 canonical（如 `ast.content.read`、`ast.dependency.readgraph`、`ast.ontology.createterm`）。

| 新 Action（canonical） | 旧名称／别名（仅边界兼容） | 资源类型 | 语义 | PEP 调用点 |
|---|---|---|---|---|
| `ast.definition.create` | `POST /assets`（隐式） | AssetDefinition | 创建资产定义 | API Interface |
| `ast.definition.read` | `asset.read`（旧） | AssetDefinition | 读取定义元数据 | Query Service |
| `ast.definition.update` | `PATCH /assets/{id}`（隐式） | AssetDefinition | 修改定义元数据 | Command Service |
| `ast.draft.create` | — | AssetDraft | 创建草稿 | Command Service |
| `ast.draft.update` | `asset.write`（旧） | AssetDraft | 编辑草稿内容 | Command Service |
| `ast.draft.delete` | — | AssetDraft | 删除未冻结草稿 | Command Service |
| `ast.version.freeze` | `POST /assets/{id}/freeze`（隐式） | AssetVersion | 冻结生成版本 | Command Service 事务首步 |
| `ast.version.read` | `asset.read`（旧，含 content） | AssetVersion | 读取版本元数据 | Query Service |
| `ast.content.read` | `asset.readContent`（旧） | AssetVersionContent | 读取冻结原文 | Query Service（独立授权） |
| `ast.version.deprecate` | `POST .../deprecate`（隐式） | AssetVersion | 废弃版本 | Command Service |
| `ast.version.readreferences` | `GET .../references`（隐式） | AssetVersion | 查询引用 | Query Service |
| `ast.version.consume` | `asset.consume`（旧） | AssetVersion | 组包消费 | 消费前置检查 |
| `ast.version.export` | `asset.export`（旧） | AssetVersion | 导出原文 | Query Service（独立授权） |
| `ast.dependency.update` | `PUT .../dependencies`（隐式） | AssetDependency | 维护依赖边 | Command Service |
| `ast.dependency.readgraph` | `GET .../dependency-graph`（隐式） | AssetDependency | 读取授权图 | Query Service |
| `ast.share.create` | `POST .../shares`（隐式） | ShareGrant | 创建共享授权 | Command Service |
| `ast.share.revoke` | `DELETE /asset-shares/{id}`（隐式） | ShareGrant | 撤销共享 | Command Service |
| `ast.share.read` | — | ShareGrant | 查询共享列表 | Query Service |
| `ast.variant.create` | `POST .../variants`（隐式） | AssetVariant | 创建变体 | Command Service |
| `ast.variant.update` | — | AssetVariant | 编辑变体 overlay | Command Service |
| `ast.variant.rebase` | `POST .../rebases`（隐式） | AssetVariant | 显式 rebase | Command Service |
| `ast.variant.materialize` | `POST .../materializations`（隐式） | Materialization | 确定性物化 | Command Service |
| `ast.variant.readdiff` | `GET /variants/{id}/diff`（隐式） | AssetVariant | 读取差异 | Query Service |
| `ast.candidate.create` | `POST /asset-candidates`（隐式） | AssetCandidate | 收集候选 | Command Service |
| `ast.candidate.transform` | `POST .../transformations`（隐式） | CandidateTransformation | 脱敏/通用化 | Command Service |
| `ast.candidate.review` | `POST .../reviews`（隐式） | CandidateReview | 评审候选 | Command Service |
| `ast.candidate.handoff` | `POST .../handoff`（隐式） | CandidateHandoff | 交接草稿 | Command Service |
| `ast.schema.validate` | `POST .../validations`（隐式） | SchemaValidation | 兼容验证 | Command Service |
| `ast.schema.bindterm` | `PUT .../field-bindings`（隐式） | SchemaFieldBinding | 字段绑定术语 | Command Service |
| `ast.ontology.createterm` | `POST .../terms`（隐式） | OntologyTerm | 创建术语 | Command Service |
| `ast.ontology.deprecateterm` | `POST .../terms/{id}:deprecate`（隐式） | OntologyTerm | 废弃术语 | Command Service |
| `ast.ontology.reviewmapping` | `POST .../mappings/{id}/reviews`（隐式） | OntologyMapping | 评审映射 | Command Service |
| `ast.impact.analyze` | `POST .../impact-analyses`（隐式） | ImpactAnalysis | 创建影响分析 | Command Service |
| `ast.impact.read` | `GET /impact-analyses/{id}`（隐式） | ImpactAnalysis | 读取分析结果 | Query Service |
| `ast.audit.read` | `GET /assets/{id}/audit`（隐式） | AssetAuditEvent | 查询审计 | Query Service（独立授权） |
| `ast.tool.evaluate` | `POST .../evaluations`（隐式） | AssetEvaluation | 创建评估 | Command Service |
| `ast.connector.discover` | `POST .../discovery-runs`（隐式） | ConnectorDiscoveryRun | 启动发现 | Command Service |
| `ast.connector.acceptproposal` | `POST .../accept`（隐式） | ConnectorChangeProposal | 采纳建议 | Command Service |
| `ast.evaluation.read` | 切片旧称 readEvaluation | AssetEvaluation | 读取评估历史与重评状态 | Query Service |
| `ast.connector.readendpoint` | 切片旧称 readEndpoint | ConnectorEndpoint | 读取 endpoint 引用 | Query Service |
| `ast.highrisk.approve` | 切片旧称 highRiskApprove | HighRiskApproval | 批准 HIGH 风险变更 | Command Service |
| `ast.impact.readruntimereference` | 切片旧称 readRuntimeReference | RuntimeReference | 读取 runtime 末端引用 | Query Service |
| `ast.candidate.attachevidence` | 切片旧称 attachEvidence | CandidateRegressionEvidence | 附加回归证据 | Command Service |

**旧名称兼容规则**（边界别名，权威定义见 SEC 注册表 `aliases`）：
- 旧代码中 `asset.read` 按上下文映射为 `ast.definition.read` 或 `ast.version.read`；新代码禁止使用旧名称。
- 旧代码中 `asset.consume` 映射为 `ast.version.consume`；组包前置检查必须使用新名称。
- 旧代码中 `asset.write` 映射为 `ast.draft.update`；编辑草稿必须使用新名称。
- 兼容期内旧名称仅在入口别名解析层可识别，PEP 调用点与审计一律记录 canonical `ast.*` 名称；未在注册表登记的名称默认拒绝（fail-closed）。

### 4.8 组包重新授权与权威依赖闭包快照

EAAGP-002 在 RolePackage 创建时必须调用资产域的组包前置检查接口，资产域返回版本化的权威依赖闭包快照，字段与失效规则以 [role-closure-contract.json](role-closure-contract.json)（closureSchemaVersion=`closure-v1`）为准。不信任客户端自报闭包；调用者身份由服务端认证上下文构建的 Principal 决定，请求体不得携带权威身份。

#### 组包前置检查接口

**请求**：`versionIds` 与消费用途由调用方提供，但**调用方身份不作为授权依据**——服务端从认证上下文构建 Principal（`kind／subjectId／tenantIds／selectedTenantId`），`selectedTenantId` 为当前操作租户，资源归属租户 `ownerTenantId` 由服务端按版本解析，二者不得混用。

```json
{
  "versionIds": ["av_002"],
  "consumerContext": {
    "rolePackageId": "rp_001",
    "purpose": "role_package_create"
  },
  "requestId": "req_..."
}
```

> 服务端派生的权威 Principal（不来自请求体）：`{ "kind": "service", "subjectId": "rbr-rolesvc", "tenantIds": ["tenant_b"], "selectedTenantId": "tenant_b" }`。请求体内任何自报的 actor／tenant 仅作为提示，PEP 决策与审计一律以服务端 Principal 为准。

**服务端处理**：

1. 逐版本校验 lifecycleStatus = ACTIVE
2. 逐版本校验评估证据有效（evaluationEvidence.status = passed）
3. 计算权威依赖闭包（不信任客户端传入）：
   - 从每个 versionId 出发，沿 hard 依赖边递归遍历
   - 每一跳执行可见性过滤（`ast.dependency.readgraph` PEP）
   - 跨租户节点检查 ShareGrant 有效性（read 类授权）
   - 逐节点解析 knowledgeSnapshots／compatibilityResults／aclDecisions
   - 达到深度/节点预算时标记 partial/truncated
4. 逐版本执行 consume PEP（`ast.version.consume`），返回 Decision(effect=PERMIT／DENY)
5. 检查无 deprecated 版本
6. 生成 `dependencyDigest = SHA-256(规范化 {nodes, edges, knowledgeSnapshots, compatibilityResults, aclDecisions, algorithmVersion})`；`closureSnapshotId` 为该快照的稳定标识，`resolvedAt` 为解析时间。

**成功响应**：

```json
{
  "allowed": true,
  "closureSnapshot": {
    "closureSnapshotId": "dcs_av_...",
    "closureSchemaVersion": "closure-v1",
    "resolvedAt": "2026-11-09T10:00:00Z",
    "dependencyDigest": "sha256:...",
    "nodes": [
      {"versionId": "av_001", "contentDigest": "sha256:...", "canonicalKind": "skill", "lifecycleStatus": "ACTIVE", "ownerTenantId": "tenant_a"},
      {"versionId": "av_002", "contentDigest": "sha256:...", "canonicalKind": "skill", "lifecycleStatus": "ACTIVE", "ownerTenantId": "tenant_b"},
      {"versionId": "aver_schema_001", "contentDigest": "sha256:...", "canonicalKind": "schema", "lifecycleStatus": "ACTIVE", "ownerTenantId": "tenant_a"}
    ],
    "edges": [
      {"sourceVersionId": "av_001", "targetVersionId": "aver_schema_001", "relationType": "hard"},
      {"sourceVersionId": "av_002", "targetVersionId": "av_001", "relationType": "derived"}
    ],
    "knowledgeSnapshots": [
      {"snapshotId": "ks_sop_2026_01", "contentDigest": "sha256:...", "aclDigest": "sha256:..."}
    ],
    "compatibilityResults": [
      {"subjectVersionId": "aver_schema_001", "validationId": "sval_...", "result": "compatible", "validatorVersion": "jsonschema-validator-v1"}
    ],
    "aclDecisions": [
      {"versionId": "av_002", "action": "ast.version.consume", "effect": "PERMIT", "reasonCode": "OWNER_SAME_TENANT", "decisionId": "dec_002"},
      {"versionId": "av_001", "action": "ast.version.read", "effect": "PERMIT", "reasonCode": "EXPLICIT_SHARE_GRANT_READ", "decisionId": "dec_001"},
      {"versionId": "av_001", "action": "ast.version.consume", "effect": "DENY", "reasonCode": "CROSS_TENANT_CONSUME_NOT_SHAREABLE", "decisionId": "dec_003"}
    ],
    "closureDigest": "sha256:...",
    "algorithmVersion": "closure-v1",
    "partial": false,
    "truncated": false
  },
  "consumeDecisions": [
    {"versionId": "av_002", "effect": "PERMIT", "decisionId": "dec_002", "policyVersion": "pol_001", "policyDigest": "sha256:...", "reasonCode": "OWNER_SAME_TENANT"}
  ],
  "requestId": "req_..."
}
```

> 说明：按 H-SEC-02，跨租户共享仅暴露 read 类动作。消费者要生产消费他租户资产，必须先经 Variant／materialize 得到**本租户自有的派生版本**（此处 av_002），再消费自有版本；闭包中的 av_001 仅凭 read 授权可见，对其 consume 判定为 DENY（`CROSS_TENANT_CONSUME_NOT_SHAREABLE`）。

**失败响应**（示例对应另一请求：`versionIds` 直接包含他租户版本 `av_001`，未经物化即请求消费）：

```json
{
  "allowed": false,
  "failureReason": "CONSUME_DENIED",
  "failedVersionId": "av_001",
  "decisionId": "dec_003",
  "effect": "DENY",
  "reasonCode": "CROSS_TENANT_CONSUME_NOT_SHAREABLE",
  "policyDigest": "sha256:...",
  "requestId": "req_..."
}
```

**失败行为**：
- 任一版本 consume PEP 返回 DENY → 整体失败，不创建部分生产包
- 闭包计算 partial/truncated → 整体失败，不信任不完整闭包
- 任一版本 deprecated → 整体失败
- 任一版本评估无效 → 整体失败
- 客户端自报的 dependencyClosure／closureDigest 与权威计算不一致 → 整体失败（CLOSURE_MISMATCH），客户端自报永不覆盖服务端快照
- PDP 不可用 → 写操作 fail-closed，返回 503 AUTHORIZATION_UNAVAILABLE

**EAAGP-002 保存的字段（失效规则见 role-closure-contract.json）**：
- RolePackage 绑定 `closureSnapshotId` 与 `dependencyDigest`（非客户端自报值）
- RolePackage 记录每个精确 versionId 和 contentDigest
- RolePackage 记录 consumeDecisions 的 decisionId 列表
- 依赖边、ShareGrant/ACL、knowledgeSnapshot 或版本任一变化都会生成新的 `dependencyDigest` 与 `closureSnapshotId`，使引用旧快照的生产包判定失效；后续 Artifact/Release 可追溯到具体消费决策与快照

### 4.9 ShareGrant 增强契约

#### 字段级定义

| 字段 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| id | string | 是 | `^grant_` 前缀，全局唯一 | 授权标识 |
| versionId | string | 是 | 必须指向已冻结 AssetVersion | 精确版本授权 |
| ownerTenantId | string | 是 | 必须与 version 的 tenantId 一致 | 授权方租户 |
| granteeTenantId | string | 条件 | 与 granteeSubjectId 至少一个 | 被授权租户 |
| granteeSubjectId | string | 条件 | 与 granteeTenantId 至少一个 | 被授权主体（用户/角色） |
| actions | string[] | 是 | 仅允许 Human 批准的只读子集（见下） | 授权动作列表 |
| expiresAt | datetime | 是 | 必须 > createdAt，最长 90 天（Human 已批准），到期自动失效，可显式续期 | 有效期截止 |
| revokedAt | datetime? | 否 | null=有效，非 null=已撤销 | 撤销时间 |
| revokedBy | string? | 否 | revokedAt 非 null 时必填 | 撤销操作者 |
| revocationReason | string? | 否 | 安全审计用 | 撤销原因 |
| createdBy | string | 是 | 服务端从认证上下文获取 | 创建者 |
| createdAt | datetime | 是 | 服务端生成 | 创建时间 |
| revision | integer | 是 | 初始=1，撤权时+1 | 乐观锁 |

#### actions 允许值与语义（Human 已批准，H-SEC-02／2026-11-09）

ShareGrant 仅可授予**只读类**动作；可见性≠可消费，跨租户消费一律禁止（须先物化为本租户自有版本）。

| Action | 语义 | 是否可共享 | 是否隐含其他 | 敏感级别 |
|---|---|---|---|---|
| `ast.version.read` | 读取版本元数据 | ☑ 可 | 否 | 低 |
| `ast.content.read` | 读取冻结原文（可见性级） | ☑ 可 | 不隐含 version.read | 中 |
| `ast.version.consume` | 组包消费 | ☒ 禁止共享 | — | 中 |
| `ast.version.export` | 导出原文 | ☒ 禁止经 ShareGrant | 敏感原文导出需独立审批 | 高 |
| `ast.variant.create` | 派生 Variant | ☒ 禁止共享 | 物化后归消费者租户所有 | 中 |

**分离原则（visible／raw／install／execute）**：
- **visible**：read 类 Grant 仅授予目录与正文的读取可见性；
- **raw**：敏感原文（含秘密、个人数据、受控材料）不进入任何共享闭包，导出需独立的原文导出审批（`ast.version.export` 走审批流，不由 Grant 授予）；
- **install／execute**：安装与执行属消费链路，只作用于消费者租户自有的物化版本，不因 read Grant 获得。

**禁止在 ShareGrant 中出现的动作**：
- `ast.version.consume`、`ast.version.export`、全部 `ast.draft.*`、`ast.version.freeze`、`ast.version.deprecate`：消费/导出/编辑/生命周期动作不可共享（未注册或不在批准子集的 Action 一律 fail-closed 拒绝创建 Grant）
- `ast.share.create`：不可再共享

#### Human 决策卡（已批准：Human／2026-11-09）

| 决策项 | 已批准值 | 执行行为 |
|---|---|---|
| 允许共享的 Action 范围 | 仅只读元数据与正文（read 类）；禁止 export／consume／write／execute | 创建 Grant 时校验 actions ⊆ 批准子集，否则 422 |
| 最长共享期限 | 90 天，到期自动失效，可显式续期 | expiresAt − createdAt ≤ 90d，非法请求拒绝 |
| 敏感原文是否允许共享 | 否 | raw 不入闭包可见集；导出走独立原文导出审批 |
| 已部署实例撤权政策 | 撤权停止新访问／下载／安装；已部署实例仅禁止新运行，人工评估存量 | 下一请求 DENY；不强制回滚已发布 Release |
| 撤权生效时间 | 下一请求即时生效 | 不缓存已撤销的 Grant |

## 5. 状态机与生命周期

### 5.1 AssetVersion 完整状态机

```text
                    ┌──────────────────────────────────────────┐
                    │                                          │
Draft ──freeze──> Active ──deprecate──> Deprecated             │
  │                  │                       │                 │
  │                  └──评估追加─────────────┘                 │
  │                                                          │
  └──abandon(仅未引用Draft可清理)                               │
                                                              │
  非法流转：                                                   │
  ✗ Draft → Deprecated（必须先 freeze）                        │
  ✗ Deprecated → Active（不回滚状态，创建新版本）               │
  ✗ Active → Draft（冻结不可逆）                               │
  ✗ 任何状态 → 物理删除（被引用版本 RESTRICT）                  │
```

#### 状态转换详表

| 当前状态 | 触发动作 | 前置条件 | 目标状态 | 副作用 | 审计事件 | 非法时响应 |
|---|---|---|---|---|---|---|
| Draft | freeze | revision 匹配、PEP PERMIT、validator pass、秘密扫描 pass | Active | 创建 AssetVersion + FrozenContent + 依赖边 | ast.version.freeze | 409/403/422，事务回滚 |
| Draft | abandon | 无冻结版本引用 | 物理删除 | 清除 Draft 和相关 Proposal | ast.draft.delete | 409 若已有引用 |
| Active | deprecate | replacedByVersionId 有效、PEP PERMIT | Deprecated | 阻止新 consume | ast.version.deprecate | 403/422 |
| Active | appendEvaluation | 评估 validator pass | Active（不变） | 追加 Evaluation 记录 | ast.evaluation.append | 422 若 validator 失败 |
| Deprecated | readReferences | PEP PERMIT | Deprecated（不变） | 无 | ast.version.readreferences | 403 |
| 任何 | consume（新引用） | — | — | — | — | 409 ASSET_VERSION_DEPRECATED 或 ASSET_NOT_FROZEN |
| 任何 | updateContent | — | — | — | — | 409 IMMUTABLE_VERSION_VIOLATION |
| 任何 | physicalDelete | — | — | — | — | 409 若被引用；仅未引用 Draft 可删除 |

### 5.2 AssetDraft 状态机

```text
Created ──edit──> Editing ──freeze──> Frozen（终态，转为 AssetVersion）
                    │                     │
                    └──abandon──> Deleted  │
                                                  │
                    Editing ←──edit──┘（不，Frozen 不可回退）
                    
  非法流转：
  ✗ Frozen → Editing（冻结不可逆）
  ✗ 并发 edit 不带 revision → 409 ASSET_REVISION_CONFLICT
```

| 当前状态 | 触发动作 | 前置条件 | 目标状态 | 副作用 |
|---|---|---|---|---|
| Created | edit | PEP PERMIT、revision 匹配 | Editing | workingContent 更新、revision+1 |
| Editing | edit | PEP PERMIT、revision 匹配 | Editing | workingContent 更新、revision+1 |
| Editing | freeze | PEP PERMIT、revision 匹配、validator pass | Frozen | 创建 AssetVersion |
| Editing | abandon | PEP PERMIT、无冻结版本 | Deleted | 清除 Draft |

### 5.3 Schema／本体验证状态机

```text
Pending ──start──> Running ──success──> Succeeded
                       │                    │
                       └──failure──> Failed  │
                                        │    │
                                        └────┘（可重试）

Succeeded 的结果值：compatible / incompatible（是运行结论，不是运行失败）
Failed 的错误分类：validator_error / import_error / internal_error（可重试分类）
```

| 当前状态 | 触发动作 | 前置条件 | 目标状态 | 副作用 |
|---|---|---|---|---|
| Pending | start | validator 可用 | Running | 开始验证 |
| Running | success | 验证完成 | Succeeded | 写入 validation 记录 |
| Running | failure | 验证出错 | Failed | 写入错误分类 |
| Failed | retry | 错误已修复 | Pending | 重新排队 |

### 5.4 Variant 状态机

```text
Active ──parent变化──> RebaseRequired ──无冲突rebase──> Active
   │                         │
   │                         └──有冲突──> Conflict ──逐项解决──> Active
   │                                                              │
   └──deprecated（保留物化历史）                                    │
                                                                  │
  非法流转：                                                       │
  ✗ RebaseRequired → 直接物化（必须先 rebase）                     │
  ✗ Conflict → Active 不逐项解决（必须每个 path 都有 resolution）  │
  ✗ 修改 parentVersionId 不经过 rebase（隐式变更禁止）             │
```

| 当前状态 | 触发动作 | 前置条件 | 目标状态 | 副作用 |
|---|---|---|---|---|
| Active | parentVersionChanged（检测） | parent 新版本存在 | RebaseRequired | 标记需要 rebase |
| RebaseRequired | rebase（无冲突） | revision 匹配、same-asset | Active | 新 VariantRevision |
| RebaseRequired | rebase（有冲突） | revision 匹配 | Conflict | 写入 VariantConflict |
| Conflict | resolveConflict | 每个 path 都有 resolution | Active | 更新冲突状态 |
| Active | materialize | PEP PERMIT、revision 匹配 | Active（不变） | 创建新 AssetVersion |

### 5.5 Candidate 状态机

```text
Collected ──sanitize──> SanitizationPending ──sanitize完成──> GeneralizationPending
                                                                      │
                 ┌────────────────────────────────────────────────────┘
                 ▼
ReviewPending ──review──> RegressionPending ──regression──> Approved
                 │                                              │
                 │                                              └──handoff──> HandedOff
                 │                                                              │
                 └──reject──> Rejected                                          │
                                                                      （只创建 AssetDraft）
                 
  任何阶段：
  ├── 来源撤权/过期 → Blocked 或 Expired
  └── 秘密发现 → Blocked + 安全审计
```

| 当前状态 | 触发动作 | 前置条件 | 目标状态 | 副作用 |
|---|---|---|---|---|
| Collected | startSanitize | PEP PERMIT | SanitizationPending | 开始脱敏 |
| SanitizationPending | completeSanitize | 脱敏验证通过 | GeneralizationPending | 写入 transformation 记录 |
| GeneralizationPending | startReview | 通用化验证通过 | ReviewPending | 等待人工评审 |
| ReviewPending | approve | reviewer PEP PERMIT | RegressionPending | 追加 review 记录 |
| ReviewPending | reject | reviewer PEP PERMIT | Rejected | 追加 reject 原因 |
| RegressionPending | passRegression | 回归证据有效 | Approved | 写入 regression evidence |
| Approved | handoff | 全部门禁 true | HandedOff | 创建 AssetDraft |
| 任何 | sourceRevoked | 来源权限撤销 | Blocked | 阻止后续操作 |

## 6. 版本化 API 设计

### 6.1 通用约定

- 路径表达逻辑资源，实际挂载沿用 Governance 现有 v1 前缀；新增专业子资源保持同一主版本，breaking change 才升级主版本。
- 所有写请求带 `Idempotency-Key`；更新另带 `If-Match: <revision>` 或请求体 revision，项目需统一一种主约定。
- 服务端从认证上下文获取 actor 和租户成员；请求中的 tenantId 仅作资源选择器。
- 列表使用稳定排序 `(updatedAt, id)` 或 `(name, id)` 和不透明 cursor；`limit` 默认及最大值由容量评审确定。
- 错误响应统一：

```json
{
  "error": {
    "code": "ASSET_REVISION_CONFLICT",
    "message": "Asset revision does not match.",
    "requestId": "req_...",
    "details": {"expectedRevision": 7}
  }
}
```

- 未授权对象按安全策略返回 404 或统一 403，不能通过不同错误 details 泄露存在性；拒绝决定仍写审计。
- `details` 可含字段 path、冲突类型、兼容结论和重试信息，不得含秘密或敏感原文。

### 6.2 目录、版本与权限

| 方法与路径 | 用途 | 关键请求／响应与授权 |
| --- | --- | --- |
| GET `/assets` | 服务端目录 | kind／q／tags／ownerId／status／cursor／limit；仅返回 filter 可见项 |
| POST `/assets` | 创建 Definition＋Draft | 保留 tags/source/license；canonicalKind；create 权限 |
| GET `/assets/{assetId}` | 详情 | 版本、来源、评估、授权范围内引用、审计可用性 |
| PATCH `/assets/{assetId}` | 修改目录元数据 | revision＋幂等；updateMetadata 权限 |
| GET `/assets/{assetId}/versions` | 版本列表 | status／cursor；版本级可见性过滤 |
| GET `/asset-versions/{versionId}` | 版本详情 | metadata 与 content 权限可分离；digest、状态和证据 |
| POST `/assets/{assetId}/drafts` | 创建／更新草稿 | baseVersionId、revision；写权限 |
| POST `/assets/{assetId}/freeze` | 冻结 | draftRevision、幂等；冻结事务和摘要 |
| POST `/asset-versions/{versionId}/deprecate` | 版本废弃 | reason、replacedByVersionId； deprecate 权限 |
| GET `/asset-versions/{versionId}/references` | 授权引用 | RolePackage 等 direct／indirect／runtime 引用 |
| POST `/asset-versions/{versionId}/shares` | 创建共享 | actions、grantee、expiresAt；share 权限 |
| DELETE `/asset-shares/{grantId}` | 撤销共享 | revision／reason；逻辑撤销，不删除审计 |
| GET `/assets/{assetId}/audit` | 审计查询 | 独立 audit 权限，游标和动作过滤 |

### 6.3 Tool／Connector

| 方法与路径 | 用途 | 关键点 |
| --- | --- | --- |
| PUT `/asset-versions/{versionId}/tool-details` | Draft 阶段维护 Tool 专业详情 | runtimeBinding、Schema、风险随版本冻结 |
| PUT `/asset-versions/{versionId}/connector-details` | Draft 阶段维护 Connector | 仅 secretRef；拒绝秘密原文 |
| POST `/connector-versions/{versionId}/discovery-runs` | 启动发现 | 异步、来源 digest、只读 |
| GET `/connector-discovery-runs/{runId}/proposals` | 差异建议 | path diff、风险和兼容结果 |
| POST `/connector-change-proposals/{proposalId}/accept` | 采纳为新 Draft | 人工权限＋revision，不修改已冻结版本 |
| GET `/connector-versions/{versionId}/health` | 分层健康 | 快照与实时状态分开；权限过滤 |
| POST `/tool-versions/{versionId}/evaluations` | 创建评估 | 固定夹具必须标 environmentClass |

### 6.4 Schema／Ontology

| 方法与路径 | 用途 | 关键点 |
| --- | --- | --- |
| POST `/schema-versions/{versionId}/validations` | 兼容验证 | candidateVersionId、usageDirection、mode；可异步 |
| GET `/schema-validations/{validationId}` | 验证结果 | pathDiff、import 闭包、循环路径、validatorVersion |
| GET `/schema-versions/{versionId}/imports` | import 闭包 | 精确版本、digest、partial／truncated |
| PUT `/schema-versions/{versionId}/field-bindings` | Draft 字段绑定 | sourcePath＋exact termVersionId，revision |
| POST `/ontology-versions/{versionId}/terms` | Draft 术语 | stableUri、关系与状态 |
| POST `/ontology-terms/{termId}:deprecate` | 术语废弃 | replacedByTermVersionId 或批准例外 |
| POST `/ontology-versions/{versionId}/mappings` | 创建映射 | 默认 draft |
| POST `/ontology-mappings/{mappingId}/reviews` | 追加评审 | revision、decision、输入 digest |
| POST `/ontology-versions/{versionId}/impact-validations` | 破坏影响 | domain／range／基数和授权消费路径 |

### 6.5 Variant／依赖／影响

| 方法与路径 | 用途 | 关键点 |
| --- | --- | --- |
| POST `/asset-versions/{parentVersionId}/variants` | 创建 Variant | 同 asset、允许 kind、有效共享与 createVariant 权限 |
| GET `/variants/{variantId}/diff` | Variant 与 parent 差异 | path diff，字段权限过滤 |
| POST `/variants/{variantId}/rebases` | 显式 rebase | baseRevision、newParentVersionId；返回冲突或新 revision |
| POST `/variants/{variantId}/materializations` | 确定性物化 | 幂等键、materializerVersion；同输入同 outputVersionId |
| PUT `/asset-versions/{versionId}/dependencies` | Draft 依赖维护 | relationType、精确 target、环与授权检查 |
| GET `/asset-versions/{versionId}/dependency-graph` | 授权图 | depth、nodeLimit、cursor、partial／truncated |
| POST `/asset-versions/{versionId}/impact-analyses` | 创建只读分析 | snapshotAt 或当前快照、异步 analysisId |
| GET `/impact-analyses/{analysisId}` | 查询分析 | direct／indirect／runtime、证据、建议、降级标记 |

### 6.6 Candidate

| 方法与路径 | 用途 | 关键点 |
| --- | --- | --- |
| POST `/asset-candidates` | 从 TaskRun 收集 | sourceTaskRunId、sourceDigest；服务端重取并校验来源 |
| POST `/asset-candidates/{id}/transformations` | 脱敏／通用化 | rulesetVersion、输入输出 digest |
| POST `/asset-candidates/{id}/reviews` | 追加评审 | candidateRevision、decision、reason |
| POST `/asset-candidates/{id}/regression-evidence` | 关联回归 | suiteDigest、environmentClass、result |
| POST `/asset-candidates/{id}/handoff` | 进入普通发布链 | 全部门禁；只创建 AssetDraft |
| GET `/asset-candidates/{id}` | 候选详情 | 来源、转换、评审、证据和阻断原因 |

### 6.7 建议错误码

| 错误码 | HTTP | 语义 |
| --- | --- | --- |
| ASSET_NOT_FOUND | 404 | 对象不存在或按防泄露策略不可见 |
| ASSET_FORBIDDEN | 403 | 已知对象但动作被拒绝；不泄露额外属性 |
| ASSET_REVISION_CONFLICT | 409 | revision 过期，返回当前 revision 或安全重取提示 |
| IDEMPOTENCY_PAYLOAD_CONFLICT | 409 | 同作用域同 key 不同 requestHash |
| ASSET_KIND_INVALID | 422 | kind 非 canonical enum 或不允许该操作 |
| ASSET_VERSION_NOT_FROZEN | 409 | 消费／物化目标未冻结 |
| ASSET_VERSION_DEPRECATED | 409 | 新生产引用已废弃版本 |
| FLOATING_VERSION_FORBIDDEN | 422 | latest／stable 等浮动引用 |
| IMMUTABLE_VERSION_VIOLATION | 409 | 尝试修改／删除 frozen content |
| VARIANT_PARENT_INVALID | 422 | 跨 asset、非法 kind 或父版本不可用 |
| VARIANT_REBASE_CONFLICT | 409 | 结构化 path 冲突 |
| DEPENDENCY_CYCLE | 422 | 返回授权范围内的完整循环路径和 relationType |
| SCHEMA_INCOMPATIBLE | 422 | 指定方向／模式下不兼容，带 validationId |
| ONTOLOGY_REPLACEMENT_REQUIRED | 422 | deprecated 缺有效替代 |
| SECRET_CONTENT_DETECTED | 422 | 命中秘密策略，只返回安全 path／规则 ID |
| CANDIDATE_GATE_BLOCKED | 409 | 脱敏／评审／回归／来源权限未通过 |
| ANALYSIS_PARTIAL | 200 内标志或 206（择一） | 部分结果；建议 200＋partial／truncated，避免缓存歧义 |
| AUTHORIZATION_UNAVAILABLE | 503 | PDP 不可用且无法 fail-open；写操作必须失败关闭 |

## 7. 数据库 Migration 与兼容策略

### 7.1 原则

1. 每个实施切片使用独立开发 Task ID 和独立 Migration，不在 EAAGP-001 直接创建 SQL。
2. 遵循 expand → backfill → 双读／兼容 → 校验 → contract；破坏性收缩单独批准。
3. 新 NOT NULL／FK／UNIQUE／TRIGGER 前必须检查历史数据；异常进入报告，不能静默删除或改写冻结历史。
4. 所有迁移需可重复执行、记录版本和校验结果；旧服务兼容期内保持旧列／视图。
5. 回滚代码不等于删除已创建的不可变版本、授权事件或审计。

### 7.2 分片 Migration 顺序

| 阶段 | Expand | Backfill／兼容 | Contract（后续单独批准） |
| --- | --- | --- | --- |
| M1 身份与授权 | canonicalKind、tags/source/license 完整列、ShareGrant、AuditEvent、必要索引 | kind 小写映射；重复 slug／kind 异常报告；旧服务保留原列 | 确认无旧读取后删除冗余列；共享外键不级联删除版本 |
| M2 不可变与幂等 | VersionContent、Evaluation、scoped Idempotency、生命周期列、触发器 | 校验现有 digest；异常只读隔离；双读旧／新内容 | 切换完成后禁止旧内容列写入；旧列收缩需 roll-forward 方案 |
| M3 专业详情 | Tool／Connector／Schema／Ontology 详情及证据表 | 仅从可验证现有字段生成专业草稿；未知不自动判有效 | 旧通用字段仅作兼容投影，不再是专业事实源 |
| M4 Variant／依赖 | VariantRevision／Conflict／Materialization、relationType、依赖 FK | 校验 same-asset；非法历史 Variant 隔离，不自动改 parent | 强制 FK／唯一键；删除旧全局物化键 |
| M5 分析与候选 | ImpactAnalysis、Candidate、评审与证据表 | 不从旧 flywheel 自动宣称合规；可建立来源链接待重新评审 | 旧晋升路径只保留兼容入口并标废弃 |

### 7.3 必要数据库不变量

- AssetDependency source／target 均有 AssetVersion 外键，禁止删除被引用版本；删除策略为 RESTRICT，而非 CASCADE。
- Variant parentVersionId 与 Variant.assetId 通过服务事务＋复合约束／触发器保证 same-asset；kind 有 CHECK。
- ShareGrant ownerTenant 必须与 version tenant 一致，有效期与撤销状态可校验；不在数据库层复制完整 PDP。
- frozen AssetVersionContent 触发器拒绝 UPDATE／DELETE；应用连接不能使用可绕过约束的超级用户作为日常身份。
- IdempotencyRecord 多维唯一，Materialization materializationKey 唯一，Candidate 来源幂等键唯一。
- 评审、证据和审计采用追加式；当前状态通过投影或最新指针查询。

### 7.4 回滚与 roll-forward

- 代码回滚：切回兼容旧服务，保留 expand 表和已写数据；双读保证版本详情仍可取。
- 数据回滚：不删除 frozen content、消费引用、ShareGrant 撤销事件和审计；错误授权应立即撤销并 roll-forward 修复。
- 触发器上线前失败：停止冻结／物化等写操作，保持目录只读，修复异常后重跑校验。
- 破坏性列删除、历史清理、投影不可逆替换只能 roll-forward，不承诺 SQL down migration 可恢复原数据。

## 8. 关键时序

### 8.1 授权目录与详情

1. Interface 从认证上下文构建 actor、tenant membership、requestId。
2. Query service 调用 EAAGP-003 获取可过滤的 scope／policy decision；租户筛选只缩小范围，不扩大权限。
3. SQL 按 canonicalKind、标签、owner、状态和授权 scope 过滤，稳定排序并游标分页。
4. 详情读取 Definition 后，对版本、原文、引用、审计分别执行相应 action；不可见子资源不返回。
5. 返回 decisionId／requestId 所需关联信息；允许和拒绝均写审计，前端只展示安全信息。

### 8.2 Draft 冻结

1. 校验 actor 对 asset 的 freeze 权限，开启事务并锁定 Draft／Definition。
2. 比较 request draftRevision；不符返回 409，不改变内容。
3. 规范化 kind 和内容，执行专业 validator、秘密扫描、依赖／共享与生产准入检查。
4. 计算 freezeInputDigest；若同作用域幂等记录或同冻结输入已存在，返回首次结果。
5. 在同事务创建 AssetVersion、AssetVersionContent、依赖边、初始生命周期和审计。
6. 提交后返回 versionId、contentDigest、status；后续评估只追加 Evaluation。

并发同 revision 仅一个事务成功；另一个重取后按相同幂等输入返回原版本或按 revision 冲突处理，契约需保持一致。

### 8.3 跨租户 RolePackage 消费前置

1. EAAGP-002 提供精确 versionIds 和 Role 上下文，不接受 latest／stable。
2. 资产服务验证版本 Active、评估有效、digest、依赖闭包及 deprecated 规则。
3. 对每个版本执行 consume PEP：同租户授权或有效 ShareGrant，且 Role 创建者对资产有 consume。
4. 任一项拒绝则组包失败，不通过“目录曾可见”跳过；审计包含 decisionId 和 dependencyClosureDigest。
5. EAAGP-002 保存精确版本和 digest；历史包在后续撤权／废弃后的行为按 Human 政策执行。

### 8.4 Variant 物化

1. 对 Variant 和 parent 执行 createVariant／read／materialize 权限，校验 same-asset 和 kind。
2. 读取 variantRevision、parentDigest、canonical overlay、mergeRules、materializerVersion。
3. 计算 materializationKey；已存在则返回原 outputVersionId。
4. 不存在则在事务内重新校验 revision、执行确定性合并和专业校验，创建新 AssetVersionContent。
5. 写 Materialization、derived 依赖和审计；并发唯一键冲突后读取并返回已创建结果。
6. parent 变化不自动 rebase；显式 rebase 产生新 variantRevision，之后才能用新键物化。

### 8.5 授权影响分析

1. 创建分析时记录 rootVersionId、requester、snapshotAt、算法版本和请求范围，不修改资产。
2. 从授权过滤后的反向依赖边遍历，每一跳执行可见性过滤；沿 RolePackage→Artifact→Release→Assignment 记录 runtime path。
3. 对 Schema／本体等变更关联 validationId 和兼容结论，生成 suggestReevaluate／suggestRebind／suggestUpgrade 等建议，不自动执行。
4. 达深度、节点、时间预算时保存 partial／truncated 和安全原因；异步任务可续查或重新运行。
5. 完成时计算 dependencySnapshotDigest，保存 items 和审计；UI 明示快照时间和不完整范围。

### 8.6 Candidate 交接

1. 服务端读取 TaskRun 并核对来源权限、sourceDigest；不满足则拒绝或 Blocked。
2. 脱敏和通用化分别保存 rulesetVersion、输入输出 digest 和安全证据。
3. 人工评审绑定 candidateRevision；并发修订使旧评审不能覆盖新 revision。
4. 回归证据标 E0／E1／E2、suiteDigest 和环境；全部必需门禁通过才可 Approved。
5. Handoff 以幂等事务创建普通 AssetDraft 和来源链接；之后仍走 S2 冻结、评估与 EAAGP-002 消费门禁。

## 9. 权限矩阵与审计

### 9.1 动作矩阵（逻辑角色，最终映射由 EAAGP-003／Human 批准）

| 动作 | Viewer | Editor | Publisher | Reviewer | Tenant Asset Admin |
| --- | --- | --- | --- | --- | --- |
| 查看授权目录／版本元数据 | 允许 | 允许 | 允许 | 允许 | 允许 |
| 读敏感原文／导出 | 单独授权 | 单独授权 | 单独授权 | 按评审需要 | 不默认继承，显式授权 |
| 编辑 Draft／专业详情 | 拒绝 | 允许 | 允许或仅复核 | 拒绝 | 按管理策略 |
| 冻结／版本废弃 | 拒绝 | 拒绝或提交 | 允许 | 拒绝 | 按职责分离策略 |
| 创建／撤销 ShareGrant | 拒绝 | 拒绝 | 拒绝或申请 | 拒绝 | 允许，且不能超自身权限 |
| 创建 Variant／rebase | 拒绝 | 允许 | 允许 | 拒绝 | 按策略 |
| 物化／生产 consume | 拒绝 | 拒绝或测试环境 | 允许 | 拒绝 | 不默认允许 |
| 评审 mapping／Candidate | 拒绝 | 提交 | 按职责分离 | 允许 | 不替代专业评审 |
| 影响分析 | 授权范围内只读 | 允许 | 允许 | 允许 | 允许 |
| 审计查看 | 拒绝或安全子集 | 安全子集 | 安全子集 | 相关证据 | audit 独立授权 |

规则：管理员不能通过 ShareGrant 授予自己没有的 action；共享 grantee 不能再共享；PDP 不可用写操作 fail-closed；敏感读取不能因目录可见自动允许。

### 9.2 审计最小字段

`eventId、occurredAt、requestId、principalKind、principalSubjectId、principalTenantIdsDigest、selectedTenantId、action、objectType、objectId、versionId、contentDigest、effect（PERMIT／DENY）、decisionId、policyVersion、policyDigest、revision、idempotencyKeyScopeHash、reasonCode、metadataDigest`。身份字段一律来自服务端认证上下文构建的 Principal，不记录请求体自报身份，不再使用 actor／effectiveTenantId／decision=allow 语义。

审计不记录 secretRef 指向的秘密、完整敏感文档、未脱敏 TaskRun 内容或完整 Authorization header。列表和详情拒绝也记录，但需控制高基数与日志注入。

## 10. UI／交互设计

### 10.1 工作区结构

- **目录**：六类 canonical filter、服务端标签／owner／状态筛选、稳定游标、保存视图；列可配置但不把前端前 100 条筛选当全量。
- **资产详情**：Overview、Versions、Professional Details、References、Impact、Evaluations、Shares、Audit；无权限页签不泄露数据，可显示统一无权限状态。
- **版本页**：digest、状态、废弃原因／替代、冻结证据、评估历史和精确依赖；不提供编辑 frozen content 的入口。
- **Schema／Ontology**：结构化 path diff、方向／模式、import 树与循环路径、字段绑定、术语替代和映射评审。
- **Variant**：parent digest、overlay diff、rebase 三方冲突、materializerVersion 和物化结果；冲突必须逐项可键盘操作。
- **影响分析**：图和可访问列表双视图；快照时间、partial／truncated、direct／indirect／runtime 和建议动作清晰展示。
- **Candidate**：来源、脱敏／通用化、评审时间线、回归证据等级、阻断原因；主按钮是“交接到资产草稿”，不是“发布生产”。

### 10.2 七类状态

每个切片都实现并验收：加载、空、失败、无权限、部分降级、异步进度、带 requestId 的可诊断错误。空结果与无权限文案不得混淆；partial 不使用全绿“安全”状态；失败重试沿用幂等键或按 API 指引生成新尝试。

### 10.3 可访问性与大规模降级

- 所有筛选、页签、冲突解决、评审和图节点可键盘访问；焦点顺序、标签和错误摘要明确。
- 大图默认限制节点，提供表格／列表、分页和路径查看；不只依赖颜色表达兼容或风险。
- 长异步任务显示 queued／running／succeeded／failed 和 analysisId；离开页面后可凭 ID 返回。

## 11. NFR 与可观测性

### 11.1 安全与可靠性

- 默认拒绝、写操作授权失败关闭；撤权在下一请求生效，不依赖长缓存。
- 所有关键写操作具备 revision、幂等和事务边界；数据库不可变约束是最后防线。
- 影响分析、发现和验证均有资源预算、取消／超时和 partial 语义。
- 审计和证据不可被普通资产编辑者修改；日志不记录秘密原文。

### 11.2 建议容量目标（全部待容量评审，不是当前达标声明）

| 场景 | 建议起点 | 降级与验证 |
| --- | --- | --- |
| 目录 | 单租户 100,000 definitions 的隔离数据集，常用筛选 p95 ≤ 800 ms，单页最大 100 | 合适复合索引、游标；E1 压测后调整 |
| 版本详情 | p95 ≤ 800 ms，大原文分开读取 | metadata 与 content 分离授权和加载 |
| 同步依赖图 | 默认最多 2,000 节点／5,000 边、深度 10 | 超限返回 partial／truncated 或转异步 |
| 影响分析 | 超过同步预算即异步，可查询进度 | E1 构造大图，验证无静默截断 |
| Schema import／兼容 | 限制文件数、总字节、深度和耗时 | 超限明确错误／部分结果，validatorVersion 记录 |
| 审计写入 | 与关键业务事务一致，不阻塞于外部日志系统 | 数据库事件为事实源，外发失败可重试 |

### 11.3 指标与追踪

- 指标：授权允许／拒绝、PEP 延迟／失败、目录查询延迟、冻结冲突、幂等命中、物化命中、验证耗时、图截断、Candidate 门禁阻断。
- 标签只使用低基数 kind、action、result、errorCode；不得把 assetId、actor、URI、secretRef 作为无界标签。
- requestId 贯穿 API、PEP decision、审计、异步分析和 UI；validationId／analysisId 用于专业证据关联。

## 12. 跨域消费契约摘要

### EAAGP-002 输入

`versionId、contentDigest、canonicalKind、ownerTenantId、lifecycleStatus、dependencyClosureDigest、evaluationEvidence、effectiveConsumeDecision、deprecatedPolicy`。

EAAGP-002 在 RolePackage 创建时逐资产再次执行对象 PEP，保存引用和 digest；后续 Artifact／Release／Assignment 查询用于影响分析，不回写资产 frozen content。

### EAAGP-003 输入／输出

输入：Principal（kind／subjectId／tenantIds／selectedTenantId，服务端认证上下文构建）、action、resource type／id／ownerTenant／kind／version／sensitivity、share grant 上下文和 requestId。请求体自报的 actor／tenant 仅作为提示，不作为授权依据。

输出：Decision（effect=PERMIT／DENY）、decisionId、policyVersion、policyDigest、可过滤 scope（如支持）、reasonCode 和有效期。EAAGP-001 负责调用、查询过滤和审计；对端不可用时写操作拒绝。

详见[ADR 与跨域契约草案](adr-contract-drafts.md)，均为 proposed，编号待 Manager 分配。

## 13. 开放问题

1. Human 是否批准废弃、保留、高风险 Tool 和 Candidate 政策（共享与敏感原文政策已由 H-SEC-02 于 2026-11-09 批准，见 §4.9）。
2. EAAGP-003 是否支持可下推 scope，还是由资产服务逐对象批处理 decision；需容量评估。
3. EAAGP-002 对撤权／deprecated 后已部署实例的处理策略。
4. Schema 初版方言和 JSON Schema 子集边界；是否支持外部 URI 在线解析，默认建议仅注册资产内解析。
5. 本体稳定 URI 的命名权、跨域复用和例外废弃流程。
6. Variant 允许的业务规则类型、嵌套 mergeRules 和敏感字段禁覆盖清单。
7. Candidate 对 TaskRun 的保留期限、来源删除和来源撤权后的证据可用性。
8. NFR 建议值是否转为正式验收阈值。

## 14. 推荐决策

批准“模块化单体增量扩展＋不可变版本＋显式共享＋统一 PEP＋证据化专业治理”的方向，并按[实施切片](implementation-slices.md)从 S1／S2 开始。任何专业切片不得绕过这两个前置闭环；任何动态达标声明必须以[验收计划](acceptance-plan.md)的实际执行证据为准。

## 15. REBASE-001-003 注记（2026-12-04）

> 只追加。第 295 行的 `aliasVersion=aliases-v1` 保留为历史句子。当前事实源 `.tasks/review/EAAGP-003/action-registry.json` 是 `aliases-v2`。001 不维护第二份注册表。RS-0 起以注册表现数为准，禁止再把 `ast.*` 写死为 44 条。

<!-- rs0-registry-citation
aliasVersion: aliases-v2
actionCount: 195
astActionCount: 53
-->

「不可变版本」在一期只表示 L1：API 拒绝改写已冻结内容。数据库触发器与不可变约束属于 L2 DBA 专项，尚未成为本包事实。版本 id 的新写入形式是 `${assetId}@${version}`。闭包解析与 PEP 许可分开，见 `implementation-slices.md` §15。2026-11-17 FROZEN 不含 Dev 4 P0，该排除仍然有效。本节不批准实施。
