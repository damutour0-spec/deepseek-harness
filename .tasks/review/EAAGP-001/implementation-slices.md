# EAAGP-001 数字资产中心实施切片

- 状态：OPTIMIZED，精确文件边界与 Demo 脚本已补充
- 基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 上游：[架构设计包](architecture-design-package.md)、[差距分析](gap-analysis.md)
- 验收：[验收计划](acceptance-plan.md)

## 1. 切片与协作原则

1. 每片是一个可演示、可测试、可回滚的完整业务闭环，唯一主责均设为 **Full-stack Developer A**；同一时刻只有一片拥有共享文件写权限。
2. 主责 Developer 负责该片 UI、API、Service、DB／Migration、权限、安全、测试、文档和 Demo；不涉及项必须说明理由，不得只交付一个技术层。
3. QA 独立验收，Manager 集成验收，Human 最终业务验收；Developer 自测不替代后三者。
4. 共享文件严格串行：先批准 ADR／跨域契约 → 独立 Task ID Migration → `governance/src/v1.ts`／`asset-production.ts` → `index.ts`／`migrations.mjs` 由 Manager 集成 → `console/src/api.ts`／共享类型 → `App.tsx`／导航 → 共享测试入口与根回归。
5. EAAGP-002／003 及其他任务不得并行写同一文件；跨域通过版本化契约和夹具联调，实际集成由 Manager 协调。
6. 每片先写 expand Migration 和兼容策略，再实现生产者／消费者；禁止无关重构、依赖升级和全仓格式化。

## 2. 推荐顺序与依赖

| 顺序 | 切片 | 需求 | 完整业务闭环 | 前置 |
| --- | --- | --- | --- | --- |
| 1 | S1 资产身份、授权审计与目录 | AST-001，支撑全部 | 授权用户筛选目录并查看授权详情，拒绝可审计 | EAAGP-003 PEP 契约；Human 共享原则 |
| 2 | S2 不可变版本、生命周期与幂等 | AST-002／003 | Draft 冻结、重复请求、版本废弃和固定引用 | S1；EAAGP-002 消费契约 |
| 3 | S5 本体术语、关系与映射 | AST-006 | 术语／关系建模、评审、替代和破坏检查 | S2；URI 与候选政策 |
| 4 | S4 Schema 专业治理 | AST-005 | import、方向性兼容和字段术语绑定 | S2、S5 的精确 termVersion 契约 |
| 5 | S3 Tool／Connector 来源与重评 | AST-004 | 秘密引用、发现建议、采纳和重评 | S2；Schema 变化可复用 S4，外部接口确认 |
| 6 | S6 Variant rebase 与确定性物化 | AST-007 | 合法派生、冲突解决和同输入同版本 | S2；S4／S5 专业校验；Variant 政策 |
| 7 | S7 授权依赖图与持久化影响分析 | AST-008，支撑 002 | 只读分析到生产消费末端并给出证据建议 | S1～S6 所需关系；EAAGP-002 引用接口 |
| 8 | S8 TaskRun Candidate 与 Studio 证据加固 | AST-009及相关 Studio | 脱敏、通用化、评审、回归后交接普通 Draft | S1／S2；TaskRun 契约；Candidate 政策 |

S3 与 S4／S5 的集成顺序可由 Manager 调整，但若 S3 先实施，只能使用已批准的兼容检查接口，不得自造第二套 Schema 结论。S8 的 Studio 并发与评审历史修复必须随对应业务路径完成，不能另起无归属重构。

## 3. 公共集成清单

每片开始前列出实际文件并获 Manager 确认，以下为预计共享点而非修改授权：

- Governance：`governance/src/v1.ts`、`governance/src/asset-production.ts`、`governance/src/index.ts`、相应新 service／类型、`governance/db/` 新 Migration、`governance/db/migrations.mjs`。
- 权限与消费：EAAGP-003 PEP adapter 接口、EAAGP-002 consumption adapter；正式文件由对端 Task Order 指定。
- Console：`console/src/api.ts`、`console/src/hooks.ts`、`console/src/shared-assets.ts`、`console/src/components/platform/AssetPages.tsx`、专业工作区、`console/src/App.tsx`。
- 测试与文档：该片专属测试优先；共享 smoke／浏览器入口最后串行修改；同步架构、API、权限、Migration、Demo 和回滚文档。
- 集成门禁：Developer 跑相关模块测试；Manager 在集成分支决定并执行根 `npm test` 或经批准的 core／ui 范围。本设计任务不执行这些命令。

## 4. S1：资产身份、授权审计与服务端目录

**目标**：用户只看到有权资产，可按类型、名称、标签、owner、状态进行全量服务端筛选；详情、引用和原文按动作授权，拒绝有 decision 证据。

### 范围

- **UI**：重构目录查询为服务端筛选和游标；补齐 tags/source/license 展示；详情页签权限状态；加载、空、失败、无权限、部分降级和 requestId。
- **API**：扩展既有 `/api/v1/assets` 路由族（服务端筛选、游标、canonicalKind、PATCH 元数据）、版本列表／详情、引用、审计读取；新增 `/api/v1/asset-shares`、`/api/v1/asset-audit-events`；统一错误与 canonicalKind。**不新增无前缀 `/assets` 同名族**（P0-1；legacy `/assets` 走独立 deprecate 卡）。
- **Service**：Identity context、Asset PEP adapter、授权查询 scope、目录 query service、资产审计。
- **DB／Migration**：canonicalKind 与元数据 expand、ShareGrant、AuditEvent、必要索引；历史 kind 规范化与异常报告。
- **权限**：`ast.asset.list`／`ast.asset.read`（切片旧称 readMetadata，沿用已登记动作，不新注册）／`ast.content.read`／`ast.definition.update`／`ast.version.export`／`ast.audit.read`／`ast.share.*`；列表过滤，详情防存在性泄露，敏感原文独立授权。
- **测试**：服务端筛选、稳定翻页、元数据保存、跨租户列表／详情／引用／原文、拒绝审计、PDP 不可用 fail-closed。
- **文档／Demo**：两租户三用户夹具；演示目录无泄露、共享后可见、撤权后下一请求拒绝，并展示 requestId／decisionId。

### 精确文件边界

**Governance 新增／修改**：
- `governance/src/modules/assets/identity.ts`（新增）：Identity context 提取与验证
- `governance/src/modules/assets/pep-adapter.ts`（新增）：EAAGP-003 PEP 调用封装
- `governance/src/modules/assets/catalog-service.ts`（新增）：服务端筛选与游标分页
- `governance/src/modules/assets/audit-service.ts`（新增）：审计事件写入与读取
- `governance/src/modules/assets/share-grant-service.ts`（新增）：ShareGrant CRUD
- `governance/src/v1.ts`（修改）：扩展现有 `/api/v1/assets`、`/api/v1/assets/:id`、`/api/v1/assets/:id/versions` 路由族；新增 `/api/v1/asset-shares`、`/api/v1/asset-audit-events`；**不新增无前缀 `/assets` 同名族**（P0-1；legacy `/assets` 见独立 deprecate 卡）
- `governance/src/index.ts`（修改）：挂载 assets 模块适配器
- `governance/db/migrations/20261106T000001_expand-assets.ts`（新增）：canonicalKind、metadata JSONB、ShareGrant、AuditEvent 表
- `governance/db/migrations.mjs`（修改）：注册新 Migration

**Console 新增／修改**：
- `console/src/api/assets.ts`（新增）：资产 API 客户端
- `console/src/api/shares.ts`（新增）：共享 API 客户端
- `console/src/hooks/useAssetCatalog.ts`（新增）：目录查询 hook
- `console/src/hooks/useShareGrant.ts`（新增）：共享管理 hook
- `console/src/components/platform/AssetCatalogPage.tsx`（新增）：目录页
- `console/src/components/platform/AssetDetailPage.tsx`（新增）：详情页
- `console/src/components/platform/ShareManagementDialog.tsx`（新增）：共享管理对话框
- `console/src/components/platform/AssetPages.tsx`（修改）：注册新页面路由
- `console/src/App.tsx`（修改）：添加导航入口

**测试**：
- `governance/src/modules/assets/__tests__/catalog-service.test.ts`
- `governance/src/modules/assets/__tests__/pep-adapter.test.ts`
- `governance/src/modules/assets/__tests__/audit-service.test.ts`
- `console/src/components/platform/__tests__/AssetCatalogPage.test.tsx`
- `tests/integration/asset-catalog.integration.test.ts`

**文档**：
- `docs/api/assets-v1.md`（新增）
- `docs/permissions/asset-actions.md`（新增）

### Migration 顺序

1. `20261106T000001_expand-assets.ts`：expand 阶段，新增列和表，无破坏性
2. 历史数据 backfill 脚本（独立 Migration）：规范化旧 kind 值，异常记录到 `data_migration_exceptions` 表
3. 索引创建：`(tenantId, canonicalKind)`、`(tenantId, ownerId)`、`ShareGrant(granteeId, assetId)`、`AuditEvent(timestamp)`

### Demo 脚本

1. **准备夹具**：运行 `scripts/fixtures/seed-asset-catalog.ts`，创建 tenant_A/tenant_B 各 3 个资产，tenant_A 用户 1 拥有全部，tenant_B 用户 2 拥有 1 个
2. **目录无泄露**：以 tenant_B 用户 2 登录，访问 `/assets`，仅看到自己拥有的 1 个资产，API 响应 `totalCount: 1`
3. **共享后可见**：tenant_A 用户 1 创建 ShareGrant 授予 tenant_B 用户 2 `ast.version.read` 权限，tenant_B 用户 2 刷新目录看到 2 个资产
4. **撤权即生效**：撤销 ShareGrant，tenant_B 用户 2 下一次请求返回 403，响应体包含 `requestId` 和 `decisionId`
5. **审计可查**：tenant_A 用户 1 访问 `/audit?assetId=xxx`，看到共享、撤权、读取拒绝事件
6. **PDP 故障**：模拟 EAAGP-003 PDP 不可用，所有跨租户请求返回 403（fail-closed），同租户请求正常

### 依赖与共享文件顺序

EAAGP-003 先批准 PEP 输入输出和 scope 能力；Human 先批准共享默认拒绝与不可再共享。先 Migration，再 v1 查询／命令，再 index 适配器挂载，再 Console API／类型，最后 AssetPages 和共享导航。

### 回滚

关闭新目录 API／UI feature flag，切回旧兼容只读接口；保留 ShareGrant 和审计数据。若发生错误授权，立即撤销 grant 并 roll-forward 修复，不删除审计。旧接口若仍有越权不得作为”安全回滚”，应整体禁用敏感读取。

### 完成判据

AC-AUTH／AC-CAT 用例通过；跨租户和敏感原文无泄露；共享策略仍有未决 Human 项时不得开启跨租户共享，只交付同租户闭环。

## 5. S2：Draft 冻结、不可变版本、生命周期与幂等

**目标**：Draft 可安全编辑，冻结生成不可变版本和稳定 digest；重复冻结返回同结果；版本可废弃但历史引用可复现。

### 范围

- **UI**：Draft revision、冻结确认、冲突重取、digest、版本 deprecated／replacedBy、评估历史和不可变提示。
- **API**：Draft 写、freeze、deprecate、版本详情；scoped Idempotency-Key 和 revision；拒绝 latest／stable。
- **Service**：规范化、冻结事务、内容／生命周期／评估分离、版本状态机、冻结与通用幂等。
- **DB／Migration**：AssetVersionContent、Evaluation、版本生命周期列、UPDATE／DELETE 触发器、引用 RESTRICT、digest 校验与 backfill；**IdempotencyRecord 复用既有 `idempotency_record`（`migration-v33-sec-pdp-idempotency.sql`），不新建表**（P0-2）。
- **权限**：`ast.draft.update`／`ast.version.freeze`／`ast.version.deprecate`／`ast.evaluation.read`（readEvaluation 是独立权限）；直接 SQL 的日常数据库身份也不能绕过触发器。
- **测试**：双写 revision、并发冻结、同键同／异载荷、同内容重复冻结、数据库篡改／删除、版本废弃、新组包拒绝、历史包复现。
- **文档／Demo**：同一 Draft 两标签页冲突；冻结重复点击只得到一个版本；废弃后新消费被拒、历史 digest 不变。

### 精确文件边界

**Governance 新增／修改**：
- `governance/src/modules/assets/draft-service.ts`（新增）：Draft CRUD 与 revision 管理
- `governance/src/modules/assets/freeze-service.ts`（新增）：冻结事务与 digest 计算
- `governance/src/modules/assets/version-lifecycle.ts`（新增）：版本状态机与 deprecation
- `governance/src/modules/assets/idempotency.ts`（新增）：通用幂等键服务
- `governance/src/modules/assets/content-addressable.ts`（新增）：SHA-256 contentDigest 计算
- `governance/src/asset-production.ts`（修改）：集成冻结与版本创建
- `governance/src/v1.ts`（修改）：扩展既有 `/api/v1/assets/:id/drafts`（GET／POST）、`/api/v1/assets/:id/drafts/:draftId`（PUT）、`/api/v1/assets/:id/drafts/:draftId/freeze`（POST），新增版本生命周期路由；幂等只适配 `/api/v1/assets*` 前缀，旧全局 `request_idempotency` 钩子保留（P0-2）
- `governance/db/migrations/20261106T000002_asset-version-core.ts`（新增）：AssetVersionContent、Evaluation、版本生命周期列（IdempotencyRecord 复用既有 `idempotency_record`，不新建）
- `governance/db/migrations/20261106T000003_immutable-triggers.ts`（新增）：UPDATE/DELETE 触发器
- `governance/db/migrations.mjs`（修改）：注册新 Migration

**Console 新增／修改**：
- `console/src/api/drafts.ts`（新增）：Draft API 客户端
- `console/src/api/versions.ts`（新增）：版本 API 客户端
- `console/src/hooks/useAssetDraft.ts`（新增）：Draft 编辑 hook
- `console/src/hooks/useFreeze.ts`（新增）：冻结操作 hook
- `console/src/components/platform/AssetDraftEditor.tsx`（新增）：Draft 编辑器
- `console/src/components/platform/FreezeConfirmationDialog.tsx`（新增）：冻结确认对话框
- `console/src/components/platform/AssetVersionDetail.tsx`（新增）：版本详情页
- `console/src/components/platform/AssetPages.tsx`（修改）：注册新页面

**测试**：
- `governance/src/modules/assets/__tests__/draft-service.test.ts`
- `governance/src/modules/assets/__tests__/freeze-service.test.ts`
- `governance/src/modules/assets/__tests__/idempotency.test.ts`
- `governance/src/modules/assets/__tests__/version-lifecycle.test.ts`
- `tests/integration/freeze-concurrency.integration.test.ts`
- `tests/integration/version-immutability.integration.test.ts`

**文档**：
- `docs/api/drafts-versions-v1.md`（新增）
- `docs/architecture/version-immutability.md`（新增）

### Migration 顺序

1. `20261106T000002_asset-version-core.ts`：expand 阶段，新增 AssetVersionContent、Evaluation 表与版本生命周期列；IdempotencyRecord 复用既有 `idempotency_record`，不新建
2. 历史版本 backfill：为现有 Artifact/Release 生成兼容 AssetVersion 记录，异常记入 `data_migration_exceptions`
3. `20261106T000003_immutable-triggers.ts`：创建 UPDATE/DELETE 触发器，冻结后 content 不可改
4. 约束添加：AssetVersion `contentDigest` CHECK；幂等唯一键已由 `migration-v33-sec-pdp-idempotency.sql` 的 `idempotency_record_scope_key` 固定，不重复添加

### Demo 脚本

1. **准备夹具**：创建 tenant_A 用户 1 的 Draft，初始 revision=1
2. **并发编辑冲突**：两个浏览器标签页同时打开 Draft，标签页 A 保存 revision=2，标签页 B 保存时返回 409 Conflict，响应体包含当前 revision=2
3. **冻结幂等**：标签页 A 点击冻结，Idempotency-Key=`freeze-draft-xxx`，返回 versionId=`asset_A@1.0.0`，contentDigest=`sha256:abc...`；重复点击返回同一 versionId
4. **不可变验证**：直接 SQL 尝试 UPDATE AssetVersionContent SET content='...' WHERE versionId='asset_A@1.0.0'，触发器拒绝并抛出错误
5. **版本废弃**：将 `asset_A@1.0.0` 标记为 deprecated，replacedBy=`asset_A@1.1.0`；新组包请求引用 `asset_A@1.0.0` 被拒，历史组包仍可读取 digest
6. **评估分离**：冻结后自动生成 Evaluation 记录，包含 validationId、compatibleWith、evaluatedAt；评估可独立更新不影响版本 content

### 依赖与共享文件顺序

S1 权限和审计已可用；EAAGP-002 固定版本、digest、评估、deprecated 契约先批准。Migration 先 expand／backfill，再串行修改 `asset-production.ts` 与 `v1.ts`，组包适配由 EAAGP-002 集成，最后 UI 与共享测试。

### 回滚

停止冻结／物化写操作并切回只读目录；保留已创建版本和审计。触发器或约束异常不得以关闭约束作为长期回滚；历史异常用 roll-forward 隔离和修复。destructive contract 单独审批。

### 完成判据

AC-FREEZE／AC-LIFE／AC-IDEM／AC-MIG 通过；EAAGP-002 未联调前只能声称资产侧契约测试通过，不能声称组包端到端通过。

## 6. S5：本体术语、关系、映射与替代

**目标**：在本体工作区创建精确版本术语和关系，映射经评审后供生产使用；deprecated 有替代，破坏变更有明确结果。

### 范围

- **UI**：稳定 URI／版本 URI、术语和关系编辑、import 树、映射评审时间线、deprecated＋replacedBy、domain／range／基数错误路径。
- **API**：Ontology 专业详情、terms／relations／imports／mappings／reviews／impact-validations。
- **Service**：URI 生命周期、精确 import 闭包、关系约束、映射状态机、候选弱引用和追加评审。
- **DB／Migration**：ontology_details／terms／relations／imports／mappings／review events；现有 Studio 数据只迁移可验证部分。
- **权限**：editOntology／reviewMapping／deprecateTerm／readContent；Knowledge 文档和快照原文同步接 PEP，检索 principal 改为服务端身份。
- **测试**：URI 重复、import 循环完整路径、替代环、domain／range／基数破坏、未评审 mapping 硬依赖阻断、候选修订冲突、原文越权。
- **文档／Demo**：自动候选只形成建议；评审后映射可供 Schema 绑定；术语废弃保留旧映射并提示替代。

### 精确文件边界

**Governance 新增／修改**：
- `governance/src/modules/ontology/ontology-service.ts`（新增）：本体 CRUD 与 URI 管理
- `governance/src/modules/ontology/term-service.ts`（新增）：术语版本与生命周期
- `governance/src/modules/ontology/relation-service.ts`（新增）：关系约束（domain/range/cardinality）
- `governance/src/modules/ontology/import-closure.ts`（新增）：精确 import 闭包计算与循环检测
- `governance/src/modules/ontology/mapping-service.ts`（新增）：映射状态机与评审
- `governance/src/modules/ontology/candidate-service.ts`（新增）：自动候选建议（弱引用）
- `governance/src/domain-studios/ontology-workspace.ts`（修改）：集成新服务
- `governance/src/v1.ts`（修改）：新增 `/ontologies`、`/ontologies/:id/terms`、`/ontologies/:id/relations`、`/ontologies/:id/mappings`、`/ontologies/:id/reviews` 路由
- `governance/db/migrations/20261106T000004_ontology-core.ts`（新增）：ontology_details、terms、relations、imports、mappings、review_events 表
- `governance/db/migrations.mjs`（修改）：注册新 Migration

**Console 新增／修改**：
- `console/src/api/ontologies.ts`（新增）：本体 API 客户端
- `console/src/hooks/useOntology.ts`（新增）：本体编辑 hook
- `console/src/components/studios/OntologyWorkspace.tsx`（修改）：术语、关系、映射、评审 UI
- `console/src/components/studios/KnowledgeStudio.tsx`（修改）：同步 PEP，检索改服务端身份
- `console/src/components/platform/AssetPages.tsx`（修改）：注册新页面

**测试**：
- `governance/src/modules/ontology/__tests__/ontology-service.test.ts`
- `governance/src/modules/ontology/__tests__/import-closure.test.ts`
- `governance/src/modules/ontology/__tests__/mapping-service.test.ts`
- `tests/integration/ontology-uri-lifecycle.integration.test.ts`
- `tests/browser/ontology-workspace.e2e.test.ts`

**文档**：
- `docs/api/ontologies-v1.md`（新增）
- `docs/architecture/ontology-uri-policy.md`（新增）

### Migration 顺序

1. `20261106T000004_ontology-core.ts`：expand 阶段，创建 ontology_details、terms、relations、imports、mappings、review_events 表
2. 现有 Studio 数据迁移：仅迁移可验证部分（有明确 URI、无冲突），异常记入 `data_migration_exceptions`
3. 约束添加：terms `(ontologyId, uri, version)` UNIQUE，relations `(sourceTermId, targetTermId, relationType)` CHECK，mappings `reviewStatus` CHECK ('PENDING'/'REVIEWED'/'REJECTED')
4. 索引：`terms(ontologyId, uri)`、`imports(ontologyId, importedOntologyId)`、`mappings(sourceTermId, targetTermId)`

### Demo 脚本

1. **准备夹具**：创建 ontology-A v1.0，包含 term-A1、term-A2，关系 term-A1 → term-A2
2. **URI 版本化**：term-A1 的稳定 URI=`urn:ontology-a:term-a1`，版本 URI=`urn:ontology-a:term-a1:v1.0`；创建 v1.1 时版本 URI 变化，稳定 URI 不变
3. **Import 闭包**：ontology-B import ontology-A，查询 ontology-B 的import 闭包返回 [ontology-B, ontology-A]；若 ontology-A import ontology-C，闭包返回 [ [ontology-B, ontology-A, ontology-C]
4. **循环检测**：尝试让 ontology-A import ontology-B（形成环），API 返回 400 并展示完整路径 [A→B→A]
5. **映射评审**：创建 term-A1 到 term-B1 的映射（status=PENDING），评审通过后 status=REVIEWED；未评审映射不得被 Schema 硬依赖
6. **术语废弃**：将 term-A1 deprecated，replacedBy=term-A1-new；旧映射保留但 UI 提示替代，新映射建议指向 term-A1-new
7. **候选弱引用**：Knowledge Studio 自动发现 term-A1 可能被文档引用，生成候选建议（不自动创建映射），人工评审后决定是否采纳

### 依赖与共享文件顺序

S2 版本不可变先可用；Architect／Human 批准 URI 所有权、跨域 import 和候选政策。先独立 Migration 和专业 service，再 domain-studios 适配，最后 OntologyWorkspace、KnowledgeStudio 和共享入口。

### 回滚

关闭新专业写入口，保留已评审事件和版本；检索与原文权限修复不能回滚为请求体 principal。历史 mapping 不删除；异常新映射通过 deprecated／roll-forward 处理。

### 完成判据

AC-ONT／AC-STUDIO-AUTH／相关浏览器用例通过；自动候选未成为生产硬依赖。

## 7. S4：Schema import、方向性兼容与字段绑定

**目标**：用户可验证两个精确 Schema 版本在指定使用方向和模式下的兼容性，获得可复验 path diff，并绑定字段到精确术语版本。

### 范围

- **UI**：方言／validatorVersion、import 闭包、循环路径、兼容方向和模式、结构化 path diff、字段术语绑定和验证历史。
- **API**：validations、validation detail、imports、field-bindings；支持异步与 partial。
- **Service**：版本化 validator、usageDirection、backward／forward／full、import 解析、循环检测、证据摘要、exact term binding。
- **DB／Migration**：schema_details／imports／validations／field_bindings；通用 sourcePath 不自动视为已审批绑定。
- **权限**：editSchema／validate／bindTerm／readValidation；跨租户 import 需有效共享，绑定术语也需可见。
- **测试**：新增必填字段、字段删除、类型收窄在不同方向的结果；嵌套 path、循环、缺失 import、验证器版本差异、术语撤权／废弃、超长输入降级。
- **文档／Demo**：Producer／Consumer 两组用例展示“同一变更方向不同结论不同”；validationId 可在影响分析复用。

### 精确文件边界

**Governance 新增／修改**：
- `governance/src/modules/schema/schema-service.ts`（新增）：Schema CRUD 与版本管理
- `governance/src/modules/schema/validator.ts`（新增）：版本化 validator（v1.0, v1.1, ...）
- `governance/src/modules/schema/compatibility-checker.ts`（新增）：方向性兼容检查（backward/forward/full）
- `governance/src/modules/schema/import-resolver.ts`（新增）：import 闭包解析与循环检测
- `governance/src/modules/schema/field-binding-service.ts`（新增）：字段到术语版本的精确绑定
- `governance/src/modules/schema/validation-service.ts`（新增）：验证任务编排与结果存储
- `governance/src/domain-studios/schema-workspace.ts`（修改）：集成新服务
- `governance/src/v1.ts`（修改）：新增 `/schemas`、`/schemas/:id/validate`、`/schemas/:id/imports`、`/schemas/:id/field-bindings`、`/validations/:id` 路由
- `governance/db/migrations/20261106T000005_schema-core.ts`（新增）：schema_details、imports、validations、field_bindings 表
- `governance/db/migrations.mjs`（修改）：注册新 Migration

**Console 新增／修改**：
- `console/src/api/schemas.ts`（新增）：Schema API 客户端
- `console/src/hooks/useSchemaValidation.ts`（新增）：验证任务 hook
- `console/src/components/studios/SchemaWorkspace.tsx`（修改）：验证、import、字段绑定 UI
- `console/src/components/studios/ValidationResultPanel.tsx`（新增）：path diff 展示
- `console/src/components/platform/AssetPages.tsx`（修改）：注册新页面

**测试**：
- `governance/src/modules/schema/__tests__/validator.test.ts`
- `governance/src/modules/schema/__tests__/compatibility-checker.test.ts`
- `governance/src/modules/schema/__tests__/import-resolver.test.ts`
- `governance/src/modules/schema/__tests__/field-binding-service.test.ts`
- `tests/integration/schema-validation-matrix.integration.test.ts`
- `tests/browser/schema-workspace.e2e.test.ts`

**文档**：
- `docs/api/schemas-v1.md`（新增）
- `docs/architecture/schema-compatibility-directions.md`（新增）

### Migration 顺序

1. `20261106T000005_schema-core.ts`：expand 阶段，创建 schema_details、imports、validations、field_bindings 表
2. 现有 Schema 数据迁移：将旧 Schema 定义转为新版本格式，保留 sourcePath 但不自动认定为已审批绑定
3. 约束添加：validations `(schemaId, validatorVersion, usageDirection)` CHECK，field_bindings `(fieldPath, termVersionId)` UNIQUE
4. 索引：`imports(schemaId, importedSchemaId)`、`validations(schemaId, createdAt)`、`field_bindings(schemaId)`

### Demo 脚本

1. **准备夹具**：创建 schema-A v1.0（字段：name:string, age:number），schema-B v1.0 import schema-A
2. **方向性兼容检查**：
   - Producer 视角（backward compatible）：schema-A v1.1 新增可选字段 email:string，检查 v1.0→v1.1 返回 `{compatible: true, direction: 'backward', pathDiff: [{path: '/email', change: 'added', optional: true}]}`
   - Consumer 视角（forward compatible）：检查 v1.1→v1.0 返回 `{compatible: false, direction: 'forward', reason: 'consumer cannot parse new required field'}`
3. **Import 闭包**：schema-C import schema-B，schema-B import schema-A，查询 schema-C 的 import 闭包返回 [schema-C, schema-B, schema-A]
4. **循环检测**：尝试让 schema-A import schema-C（形成环），API 返回 400 并展示路径 [A→B→C→A]
5. **字段术语绑定**：将 schema-A 的 name 字段绑定到 ontology-A term-A1 v1.0（精确版本），绑定后 field_bindings 记录 `(schemaId, '/name', 'urn:ontology-a:term-a1:v1.0')`
6. **术语撤权影响**：若 term-A1 v1.0 被 deprecated，查询 schema-A 的验证历史显示 `warning: bound term deprecated`，但不自动阻断使用
7. **异步验证**：提交大规模 Schema 验证（>1000 字段），API 返回 `{validationId: 'val_001', status: 'PENDING'}`，轮询 `/validations/val_001` 直到 status='COMPLETED'
8. **Partial 降级**：验证器版本不匹配时返回 `{status: 'PARTIAL', validatedSubset: [...], skippedReasons: [...]}`

### 依赖与共享文件顺序

S2、S5 完成；Architect 批准初版方言与子集。先纯 validator 及固定夹具，再 Migration／API，最后专业工作台；不修改独立 `ontology/src/validator.ts` 冒充治理链接入，适配点需明示。

### 回滚

关闭新验证和绑定写入口，保留历史 validation 证据；冻结／消费若依赖新兼容结论，在 validator 不可用时 fail-closed 或明确降级为阻断，不回退为”默认兼容”。

### 完成判据

AC-SCHEMA 正常／异常／方向矩阵、越权、规模和浏览器用例通过；所有结果可复验。

## 8. S3：Tool／Connector 来源、差异建议与重评

**目标**：Tool 运行绑定和 Schema 可复验，Connector 仅保存 secretRef；发现只生成建议，采纳后形成新 Draft，风险或不兼容变化触发重评。

### 范围

- **UI**：Tool 绑定、风险、Schema 与评估；Connector 数据范围、secretRef 掩码、分层健康、发现差异和采纳评审。
- **API**：tool／connector details、discovery runs、proposals、accept、health、evaluations。
- **Service**：秘密策略、发现快照、proposal diff、风险 delta、评估失效和重评编排；固定夹具与真实证据分级。
- **DB／Migration**：tool_details／connector_details／health_snapshots／discovery_runs／change_proposals／evaluation links。
- **权限**：`ast.asset.read` 与 `ast.connector.readendpoint`／`sec.secretref.read`／`ast.version.export` 分离；`ast.connector.discover`／`ast.connector.acceptproposal`／`ast.tool.evaluate`／`ast.highrisk.approve`。`sec.secret.resolve` 不在本切片。秘密原文永不入 API／审计。
- **测试**：私钥／token 各类安全夹具、敏感原文越权、发现不直接改资产、重复采纳幂等、风险提升和不兼容重评、真实 runtimeBinding 的 E2。
- **文档／Demo**：模拟 Connector 发现字段变化，人工采纳为新 Draft；E0 标固定夹具，真实 DSH／节点另出 E2 证据。

### 精确文件边界

**Governance 新增／修改**：
- `governance/src/modules/tools/tool-service.ts`（新增）：Tool 元数据与 runtimeBinding 管理
- `governance/src/modules/connectors/connector-service.ts`（新增）：Connector 元数据与 secretRef 策略
- `governance/src/modules/connectors/secret-policy.ts`（新增）：秘密引用掩码与访问控制
- `governance/src/modules/tools/discovery-service.ts`（新增）：发现运行与快照
- `governance/src/modules/tools/proposal-service.ts`（新增）：差异建议与采纳
- `governance/src/modules/tools/health-service.ts`（新增）：分层健康检查
- `governance/src/modules/tools/reevaluation-service.ts`（新增）：风险 delta 与重评编排
- `governance/src/v1.ts`（修改）：新增 `/tools`、`/connectors`、`/discovery-runs`、`/proposals`、`/health` 路由
- `governance/db/migrations/20261106T000006_tool-connector-core.ts`（新增）：tool_details、connector_details、health_snapshots、discovery_runs、change_proposals 表
- `governance/db/migrations.mjs`（修改）：注册新 Migration

**Console 新增／修改**：
- `console/src/api/tools.ts`（新增）：Tool API 客户端
- `console/src/api/connectors.ts`（新增）：Connector API 客户端
- `console/src/hooks/useToolDiscovery.ts`（新增）：发现运行 hook
- `console/src/components/studios/ToolWorkspace.tsx`（修改）：绑定、风险、评估 UI
- `console/src/components/studios/ConnectorWorkspace.tsx`（修改）：secretRef 掩码、健康、差异 UI
- `console/src/components/platform/AssetPages.tsx`（修改）：注册新页面

**测试**：
- `governance/src/modules/tools/__tests__/tool-service.test.ts`
- `governance/src/modules/connectors/__tests__/connector-service.test.ts`
- `governance/src/modules/connectors/__tests__/secret-policy.test.ts`
- `governance/src/modules/tools/__tests__/discovery-service.test.ts`
- `governance/src/modules/tools/__tests__/proposal-service.test.ts`
- `tests/integration/tool-connector-security.integration.test.ts`
- `tests/browser/tool-workspace.e2e.test.ts`

**文档**：
- `docs/api/tools-connectors-v1.md`（新增）
- `docs/security/secret-reference-policy.md`（新增）

### Migration 顺序

1. `20261106T000006_tool-connector-core.ts`：expand 阶段，创建 tool_details、connector_details、health_snapshots、discovery_runs、change_proposals 表
2. 现有 Tool/Connector 数据迁移：保留原有 runtimeBinding，新增 secretRef 列，旧数据标记为 `migrationSource: 'legacy'`
3. 约束添加：connector_details `secretRef` CHECK (非空且格式合规)，discovery_runs `status` CHECK ('PENDING'/'RUNNING'/'COMPLETED'/'FAILED')
4. 索引：`tool_details(connectorId)`、`health_snapshots(toolId, timestamp)`、`change_proposals(discoveryRunId)`

### Demo 脚本

1. **准备夹具**：创建 connector-A（模拟 DSH），tool-B 绑定 connector-A，runtimeBinding=`{schema: 'schema-A v1.0'}`
2. **SecretRef 掩码**：connector-A 的 secretRef=`vault://secrets/dsh-token`，API 返回 `{secretRef: 'vault://****/dsh-token'}`，原文永不展示
3. **发现运行**：触发 discovery run，扫描 connector-A 的实际接口，发现字段变化 `{added: ['fieldX'], removed: ['fieldY'], modified: ['fieldZ']}`
4. **差异建议**：系统自动生成 proposal `{discoveryRunId: 'dr_001', changes: [...], riskLevel: 'MEDIUM', suggestedAction: 'CREATE_NEW_DRAFT'}`
5. **采纳为新 Draft**：人工审阅 proposal，点击采纳，系统创建新 AssetDraft `{name: 'tool-B v2', schema: 'schema-A v1.1', ...}`，不直接修改已冻结版本
6. **风险 delta**：proposal 的 riskLevel 从 LOW 提升到 HIGH 时，需要 `ast.highrisk.approve`，API 检查该已登记动作并记录审计
7. **重评触发**：若 proposal 涉及不兼容变化（schema 版本升级），自动触发 reevaluation，关联 validationId
8. **分层健康**：health API 返回 `{connector: {status: 'HEALTHY', lastCheck: '...'}, tool: {status: 'DEGRADED', reason: 'schema mismatch'}, runtime: {status: 'UNKNOWN', reason: 'no recent execution'}}`
9. **E0 vs E2 证据**：固定夹具测试标记为 E0（确定性），真实 DSH 测试标记为 E2（环境依赖），Demo 中明确区分

### 依赖与共享文件顺序

S2 完成；S4 提供兼容结论，或先批准接口并由 Manager 决定串行顺序。外部 Connector／DSH 接口由对应域确认；不得在本片擅自操作生产外部系统。

### 回滚

禁用 discovery 和真实调用，只保留只读元数据；撤销发现授权、作废泄露凭证；已冻结版本不可改写，新建安全版本并废弃风险版本。健康检查不得因回滚重新开放秘密读取。

### 完成判据

AC-TOOL／AC-CONNECTOR／AC-SECRET 和 E2 真实消费通过后才声明完整闭环；仅固定夹具通过时明确保留 E2。

## 9. S6：Variant 创建、rebase、冲突与确定性物化

**目标**：合法用户仅对允许资产创建 Variant，parent 变化通过显式 rebase 解决；相同规范化输入并发物化得到同一版本。

### 范围

- **UI**：parent digest、overlay diff、允许字段、revision、rebase 三方冲突、物化键／materializerVersion、结果版本。
- **API**：create variant、diff、rebase、materialization；结构化冲突和幂等。
- **Service**：same-asset／kind／权限校验、canonical overlay、mergeRules、三方 merge、确定性 materializer。
- **DB／Migration**：VariantRevision／Conflict／Materialization、same-asset 约束、kind CHECK、唯一物化键、历史非法 Variant 隔离报告。
- **权限**：createVariant／editVariant／rebase／materialize；共享 parent 不授予修改原资产；冲突响应按字段权限脱敏。
- **测试**：跨 asset、跨租户无共享、禁覆盖安全字段、并发编辑／rebase、三方冲突、重复和并发物化、materializerVersion 变化。Tool 派生改标二期，不作为一期验收，不扩大 `variant.kind`。
- **文档／Demo**：两个用户编辑同一 Variant，旧 revision 被拒；解决冲突后重复物化只返回一个 outputVersionId。

### 精确文件边界

**Governance 新增／修改**：
- `governance/src/modules/variants/variant-service.ts`（新增）：Variant CRUD 与 revision 管理
- `governance/src/modules/variants/rebase-service.ts`（新增）：三方 merge 与冲突解决
- `governance/src/modules/variants/materialization-service.ts`（新增）：确定性物化与幂等
- `governance/src/modules/variants/canonical-overlay.ts`（新增）：overlay 规范化与字段白名单
- `governance/src/asset-production.ts`（修改）：集成 Variant 创建与物化
- `governance/src/v1.ts`（修改）：新增 `/variants`、`/variants/:id/rebase`、`/variants/:id/materialize` 路由
- `governance/db/migrations/20261106T000007_variant-core.ts`（新增）：VariantRevision、Conflict、Materialization 表
- `governance/db/migrations.mjs`（修改）：注册新 Migration

**Console 新增／修改**：
- `console/src/api/variants.ts`（新增）：Variant API 客户端
- `console/src/hooks/useVariant.ts`（新增）：Variant 编辑 hook
- `console/src/hooks/useRebase.ts`（新增）：rebase 操作 hook
- `console/src/components/platform/VariantEditor.tsx`（新增）：overlay diff 编辑器
- `console/src/components/platform/RebaseConflictDialog.tsx`（新增）：三方冲突解决对话框
- `console/src/components/platform/AssetPages.tsx`（修改）：注册新页面

**测试**：
- `governance/src/modules/variants/__tests__/variant-service.test.ts`
- `governance/src/modules/variants/__tests__/rebase-service.test.ts`
- `governance/src/modules/variants/__tests__/materialization-service.test.ts`
- `tests/integration/variant-concurrency.integration.test.ts`
- `tests/integration/materialization-idempotency.integration.test.ts`
- `tests/browser/variant-editor.e2e.test.ts`

**文档**：
- `docs/api/variants-v1.md`（新增）
- `docs/architecture/variant-materialization-determinism.md`（新增）

### Migration 顺序

1. `20261106T000007_variant-core.ts`：expand 阶段，创建 VariantRevision、Conflict、Materialization 表
2. 历史 Variant 数据检查：识别不符合新约束的旧 Variant，隔离到 `quarantined_variants` 表并生成报告
3. 约束添加：VariantRevision `(assetId, parentVersionId)` CHECK (same-asset)，`overlayFields` JSONB CHECK (白名单内)，Materialization `materializationKey` UNIQUE
4. 索引：`VariantRevision(assetId, revision)`、`Conflict(variantId, createdAt)`、`Materialization(materializationKey)`

### Demo 脚本

1. **准备夹具**：创建 asset_A versionId=`asset_A@1.0.0`，parentDigest=`sha256:parent...`
2. **创建 Variant**：用户 1 对 asset_A 创建 Variant，`{parentVersionId: 'asset_A@1.0.0', overlay: {fieldX: 'value1'}, allowedFields: ['fieldX']}`，返回 variantId=`var_001`，revision=1
3. **并发编辑冲突**：用户 2 同时编辑 var_001，提交 `{revision: 1, overlay: {fieldX: 'value2'}}`；系统检测到 revision 冲突，返回 409 并附带当前 revision=2
4. **三方 Rebase**：用户 1 解决冲突，调用 `/variants/var_001/rebase`，系统执行三方 merge（base=asset_A@1.0.0，theirs=user2 changes，ours=user1 changes），生成 conflict resolution 记录
5. **字段白名单**：尝试 overlay 修改非白名单字段 `{fieldY: '...'}`，API 返回 400 `{error: 'field not in whitelist', allowedFields: ['fieldX']}`
6. **确定性物化**：调用 `/variants/var_001/materialize`，计算 materializationKey=`SHA-256(tenantId + parentDigest + variantRevision + canonicalOverlay + mergeRules + materializerVersion)`，返回 outputVersionId=`asset_A@1.1.0`
7. **幂等验证**：重复调用同一 materialize 请求（相同 materializationKey），返回同一 outputVersionId=`asset_A@1.1.0`，不创建新版本
8. **并发物化**：两个请求同时调用 materialize（相同输入），数据库唯一唯一约束保证只创建一个 Material记录，第二个请求请求等待后返回同一结果
9. **materializerVersion 变化**：升级 materializer 版本（v1.0→v1.1），相同 overlay 产生不同 materializationKey，物化生成新版本 asset_A@1.2.0（与 asset_A@1.1.0 不同）

### 依赖与共享文件顺序

S2 完成，S4／S5 提供专业校验；Human／Architect 批准 kind 和 mergeRules。先历史数据检查和 Migration，再 asset-production service，最后 v1 与 Console。

### 回滚

禁用新 Variant 写和物化，保留已有 Variant／版本／审计；错误物化版本 deprecated 而非删除。回滚代码不将 parent 自动退回旧版本，必须显式新 revision。

### 完成判据

AC-VARIANT／AC-MATERIALIZE／并发和越权用例通过；同输入唯一结果有数据库证据。

## 10. S7：授权依赖图与持久化影响分析

**目标**：用户在授权范围内查看 hard／weak／derived 图，创建只读影响分析，追溯 direct／indirect／runtime 影响、兼容证据和建议动作，并明确不完整结果。

### 范围

- **UI**：图／列表双视图、关系类型、授权空态、快照时间、分析进度、partial／truncated、建议和 evidence link。
- **API**：dependencies、dependency-graph、impact-analyses；限制 depth／nodes／edges，异步 analysisId。
- **Service**：分类环策略、授权反向遍历、快照摘要、兼容结论聚合、建议生成；不自动升级。
- **DB／Migration**：依赖 FK／relationType、DependencyClosure、ImpactAnalysis／Item、索引与历史边完整性报告。
- **权限**：`ast.dependency.readgraph`（readGraph 的 canonical，不另注册）／`ast.impact.analyze`／`ast.impact.readruntimereference`；每一跳和末端引用都过滤，跨租户仅有效共享；分析结果再次读取需授权。
- **测试**：硬环完整路径、弱／派生策略、跨租户节点与计数泄露、5000 边以上截断、快照无副作用、撤权后结果不可读、EAAGP-002 末端影响。
- **文档／Demo**：Schema 变更后分析到 RolePackage／Assignment，展示 suggestReevaluate 和 validationId；无自动发布或修改。

### 精确文件边界

**Governance 新增／修改**：
- `governance/src/modules/dependencies/dependency-service.ts`（新增）：依赖边 CRUD 与关系类型管理
- `governance/src/modules/dependencies/closure-service.ts`（新增）：授权依赖闭包计算（BFS/DFS）
- `governance/src/modules/dependencies/cycle-detector.ts`（新增）：hard/weak/derived 分类环检测
- `governance/src/modules/dependencies/impact-analysis-service.ts`（新增）：只读影响分析与快照
- `governance/src/modules/dependencies/compatibility-aggregator.ts`（新增）：兼容结论聚合
- `governance/src/modules/dependencies/recommendation-engine.ts`（新增）：建议动作生成
- `governance/src/v1.ts`（修改）：新增 `/dependencies`、`/dependency-graph`、`/impact-analyses` 路由
- `governance/db/migrations/20261106T000008_dependency-core.ts`（新增）：dependencies、DependencyClosure、ImpactAnalysis、ImpactAnalysisItem 表
- `governance/db/migrations.mjs`（修改）：注册新 Migration

**Console 新增／修改**：
- `console/src/api/dependencies.ts`（新增）：依赖图 API 客户端
- `console/src/api/impact-analysis.ts`（新增）：影响分析 API 客户端
- `console/src/hooks/useDependencyGraph.ts`（新增）：图查询 hook
- `console/src/hooks/useImpactAnalysis.ts`（新增）：分析任务 hook
- `console/src/components/platform/DependencyGraphView.tsx`（新增）：图/列表双视图
- `console/src/components/platform/ImpactAnalysisPanel.tsx`（新增）：分析结果面板
- `console/src/components/platform/AssetPages.tsx`（修改）：注册新页面

**测试**：
- `governance/src/modules/dependencies/__tests__/dependency-service.test.ts`
- `governance/src/modules/dependencies/__tests__/closure-service.test.ts`
- `governance/src/modules/dependencies/__tests__/cycle-detector.test.ts`
- `governance/src/modules/dependencies/__tests__/impact-analysis-service.test.ts`
- `tests/integration/dependency-authorization.integration.test.ts`
- `tests/integration/impact-analysis-scale.integration.test.ts`
- `tests/browser/dependency-graph.e2e.test.ts`

**文档**：
- `docs/api/dependencies-v1.md`（新增）
- `docs/architecture/impact-analysis-methodology.md`（新增）

### Migration 顺序

1. `20261106T000008_dependency-core.ts`：expand 阶段，创建 dependencies、DependencyClosure、ImpactAnalysis、ImpactAnalysisItem 表
2. 历史依赖边迁移：从现有 Schema/Tool/Connector 关系提取依赖边，标记 `relationType` 和 `source`
3. 约束添加：dependencies `(sourceId, targetId, relationType)` CHECK，DependencyClosure `closureDigest` CHECK (SHA-256 格式)
4. 索引：`dependencies(sourceId)`、`dependencies(targetId)`、`DependencyClosure(assetId, computedAt)`、`ImpactAnalysis(createdAt)`、`ImpactAnalysisItem(analysisId, assetId)`

### Demo 脚本

1. **准备夹具**：创建依赖图 schema-A → tool-B → connector-C → asset-D，关系类型分别为 hard、weak、derived
2. **授权依赖闭包**：用户 1 有 schema-A 和 tool-B 的 `ast.dependency.readgraph` 权限，查询 schema-A 的依赖闭包返回 `{nodes: [schema-A, tool-B], edges: [(schema-A, tool-B, hard)]}`，connector-C 和 asset-D 因无权限被过滤
3. **硬环检测**：添加依赖边 asset-D → schema-A（形成环），调用 `/dependency-graph/cycle-detection`，返回 `{hasCycle: true, cyclePath: [schema-A, tool-B, connector-C, asset-D, schema-A], cycleType: 'hard'}`
4. **影响分析任务**：对 schema-A 创建影响分析，API 返回 `{analysisId: 'impact_001', status: 'PENDING'}`；后台计算 direct/indirect/runtime 影响
5. **分析进度查询**：轮询 `/impact-analyses/impact_001`，返回 `{status: 'RUNNING', progress: 45, estimatedCompletion: '...'}`
6. **Partial/Truncated 标记**：若图规模超过 5000 边，分析结果标记 `{status: 'COMPLETED', partial: true, truncated: true, analyzedSubset: [...], truncationReason: 'edge limit exceeded'}`
7. **兼容结论聚合**：分析结果包含 `{affectedAssets: [{assetId: 'tool-B', compatibility: 'INCOMPATIBLE', validationId: 'val_001'}, {assetId: 'connector-C', compatibility: 'UNKNOWN', reason: 'no validation available'}]}`
8. **建议动作**：对 INCOMPATIBLE 资产生成 `{assetId: 'tool-B', suggestion: 'suggestReevaluate', validationId: 'val_001', reason: 'schema change breaks compatibility'}`
9. **快照无副作用**：影响分析只读取依赖图，不修改任何资产；快照时间戳 `analyzedAt` 记录分析时刻
10. **撤权后不可读**：撤销用户对 tool-B 的 `ast.dependency.readgraph` 后，再次查询分析结果，tool-B 从 affectedAssets 中消失

### 依赖与共享文件顺序

S1～S6 中已存在的关系类型按批准契约接入；EAAGP-002 提供引用回查接口。先依赖约束 Migration，再查询／分析 service，v1 串行集成，最后图 UI 和共享性能入口。

### 回滚

停止新分析任务并只读保留历史快照；图 API 可切到受限同步模式，但不得恢复全表未授权读取。错误快照不作消费依据，roll-forward 生成新 analysisId。

### 完成判据

AC-GRAPH／AC-IMPACT／授权／降级／无副作用及浏览器列表降级通过；EAAGP-002 未联调时保留 runtime 末端验收。

## 11. S8：TaskRun Candidate 与 Studio 权限／证据加固

**目标**：真实 TaskRun 经脱敏、通用化、评审和回归后交接到普通 AssetDraft；Studio 写操作有 revision 和追加评审历史，固定夹具证据不冒充实机。

### 范围

- **UI**：来源与 digest、转换证据、评审时间线、回归环境等级、阻断原因和“交接到草稿”；Studio 冲突与无权限状态。
- **API**：Candidate CRUD 受限子集、transformations、reviews、regression-evidence、handoff；旧 flywheel 兼容入口标废弃。
- **Service**：TaskRun 来源校验、来源幂等、状态机、脱敏／通用化规则、证据门禁、普通 Draft 创建；Studio revision 服务。
- **DB／Migration**：Candidate／Transformation／Review／RegressionEvidence／Handoff；Studio 追加评审事件；不从旧 skill 自动认定合规。
- **权限**：`run.task.read`（readSourceTaskRun 沿用已登记 RUN 动作）／`ast.candidate.transform`（sanitize、generalize）／`ast.candidate.review`／`ast.candidate.attachevidence`／`ast.candidate.handoff`；来源撤权立即 Blocked；原文独立授权。
- **测试**：未脱敏／未评审／缺回归不可交接、重复晋升、来源 digest 变化、并发评审、撤权、秘密夹具、固定夹具证据标签、普通冻结链衔接。
- **文档／Demo**：从受控 TaskRun 夹具开始，逐步解除门禁并只创建 Draft；展示旧 flywheel 不等同新 Candidate。真实 TaskRun／DSH 另做 E2。

### 精确文件边界

**Governance 新增／修改**：
- `governance/src/modules/candidates/candidate-service.ts`（新增）：Candidate CRUD 与状态机
- `governance/src/modules/candidates/source-verification.ts`（新增）：TaskRun 来源校验与幂等
- `governance/src/modules/candidates/transformation-service.ts`（新增）：脱敏与通用化规则
- `governance/src/modules/candidates/review-service.ts`（新增）：评审历史与追加追加评审
- `governance/src/modules/candidates/regression-evidence.ts`（新增）：回归证据管理
- `governance/src/modules/candidates/handoff-service.ts`（新增）：交接到普通 Draft
- `governance/src/domain-studios/candidate-workspace.ts`（新增）：Candidate Studio 服务
- `governance/src/v1.ts`（修改）：新增 `/candidates`、`/candidates/:id/transform`、`/candidates/:id/review`、`/candidates/:id/handoff` 路由
- `governance/db/migrations/20261106T000009_candidate-core.ts`（新增）：Candidate、Transformation、Review、RegressionEvidence、Handoff 表
- `governance/db/migrations.mjs`（修改）：注册新 Migration

**Console 新增／修改**：
- `console/src/api/candidates.ts`（新增）：Candidate API 客户端
- `console/src/hooks/useCandidate.ts`（新增）：Candidate 管理 hook
- `console/src/components/studios/CandidateWorkspace.tsx`（新增）：来源、转换、评审、证据 UI
- `console/src/components/studios/HandoffDialog.tsx`（新增）：交接确认对话框
- `console/src/components/platform/AssetPages.tsx`（修改）：注册新页面

**测试**：
- `governance/src/modules/candidates/__tests__/candidate-service.test.ts`
- `governance/src/modules/candidates/__tests__/source-verification.test.ts`
- `governance/src/modules/candidates/__tests__/transformation-service.test.ts`
- `governance/src/modules/candidates/__tests__/review-service.test.ts`
- `governance/src/modules/candidates/__tests__/handoff-service.test.ts`
- `tests/integration/candidate-gate-enforcement.integration.test.ts`
- `tests/browser/candidate-workspace.e2e.test.ts`

**文档**：
- `docs/api/candidates-v1.md`（新增）
- `docs/architecture/candidate-pipeline-gates.md`（新增）

### Migration 顺序

1. `20261106T000009_candidate-core.ts`：expand 阶段，创建 Candidate、Transformation、Review、RegressionEvidence、Handoff 表
2. 旧 flywheel 数据迁移：将现有 `/flywheel/promote` 记录转为 Candidate 格式，标记 `legacySource: true`
3. 约束添加：Candidate `status` CHECK ('SANITIZED'/'GENERALIZED'/'REVIEWED'/'REGRESSION_PASSED'/'HANDED_OFF'/'BLOCKED')，Transformation `transformationType` CHECK ('SANITIZE'/'GENERALIZE')
4. 索引：`Candidate(sourceTaskRunId)`、`Review(candidateId, createdAt)`、`RegressionEvidence(candidateId)`、`Handoff(candidateId, draftId)`

### Demo 脚本

1. **准备夹具**：创建 TaskRun 夹具 `taskrun_001`（模拟真实执行），包含敏感数据 `{apiKey: 'sk-...', code: '...'}`
2. **来源校验**：调用 `/candidates` 创建 Candidate，`{sourceTaskRunId: 'taskrun_001'}`，系统验证 TaskRun 存在且用户有 `run.task.read`
3. **脱敏转换**：调用 `/candidates/cand_001/transform`，`{typeType: 'SANITIZE', rules: ['remove-api-keys', 'mask-pii']}`，返回 Transformation 记录 `{sanitizedDigest: 'sha256:...'}`
4. **通用化转换**：再次调用 transform，`{type: 'GENERALIZE', rules: ['extract-common-patterns']}`，返回 `{generalizedDigest: 'sha256:...'}`
5. **评审门禁**：尝试 handoff 但未评审，API 返回 400 `{error: 'missing review', requiredGates: ['REVIEWED']}`
6. **评审通过**：调用 `/candidates/cand_001/review`，`{decision: 'APPROVE', comments: '...'}`，status 变为 REVIEWED
7. **回归证据**：附加回归测试证据 `/candidates/cand_001/regression-evidence`，`{environmentLevel: 'E0', testResults: [...], evidenceDigest: 'sha256:...'}`
8. **交接到 Draft**：所有门禁通过后，调用 `/candidates/cand_001/handoff`，创建普通 AssetDraft `{draftId: 'draft_001', sourceCandidateId: 'cand_001'}`
9. **来源撤权**：撤销 TaskRun 的读取权限后，Candidate 状态自动变为 BLOCKED，无法继续 handoff
10. **旧 flywheel 对比**：展示旧 `/flywheel/promote` 直接创建 skill，新 Candidate 需经过 5 个门禁，强调两者不等同

### 依赖与共享文件顺序

S1／S2 完成；TaskRun 域先批准读取、摘要、保留和撤权契约；Human 批准脱敏、回归与评审门槛。先 Migration／Candidate service，再 v1 和旧 flywheel 适配，最后 Candidate UI、Studio 共享组件与测试。

### 回滚

禁用 Candidate 创建和 Handoff，保留来源、评审、证据和已创建 Draft；撤权立即生效。不得回滚为旧 `/flywheel/promote` 直接写生产 skill；错误 Draft 可按未冻结草稿政策处理，已冻结版本走 deprecated。

### 完成判据

AC-CANDIDATE／AC-STUDIO-CONCURRENCY／权限与交接测试通过；真实来源或回归未执行时，E2 保持未覆盖。

## 12. 集成与发布闸门

1. **契约闸门**：相关 ADR 从 proposed 转为正式批准，编号由 Manager 分配；跨域双方测试夹具一致。
2. **数据闸门**：expand／backfill／兼容性演练通过，历史异常有处置单，无静默数据清理。
3. **安全闸门**：S1／S2 以及本片越权、秘密、审计测试通过；PDP 失败关闭。
4. **业务闸门**：该片 Demo 从用户入口完整走通，不以单API成功代替闭环。
5. **证据闸门**：测试输出标 E0／E1／E2、环境、日期和未覆盖；固定夹具不升级为真实系统。
6. **回归闸门**：共享文件串行集成后执行相关模块测试，Manager 在集成分支执行规定根回归。
7. **发布闸门**：QA、Manager、Human 各自签字；设计包本身不授予生产发布权限。

## 13. 需求覆盖检查

| 需求 | 主切片 | 必须联动 |
| --- | --- | --- |
| REQ-AST-001 | S1 | S2～S8 的详情与状态 |
| REQ-AST-002 | S2 | S3～S8 的冻结与评估 |
| REQ-AST-003 | S2 | EAAGP-002、S7 |
| REQ-AST-004 | S3 | S4、真实 DSH／节点 |
| REQ-AST-005 | S4 | S5、S7 |
| REQ-AST-006 | S5 | S4、S7、S8 |
| REQ-AST-007 | S6 | S2、S4／S5 |
| REQ-AST-008 | S7 | EAAGP-002／003 |
| REQ-AST-009 | S8 | TaskRun 域、S2、EAAGP-002 后续消费 |

没有切片可在依赖契约未批准时自行改变共享 ADR；未完成项应进入完成报告的未覆盖清单，而不是通过文档勾选消除。

## 14. rebase 记录（22c4d795 → daed91a）

- 设计基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`（2026-11-06）。
- Dev 评审基线：`daed91a`；`git rev-list --count 22c4d795..daed91a` = **86**。
- 本记录复核时工作区 HEAD：`97b9cf0`（`daed91a` 之后 +10 提交，含 `ed86f21`「PEP/PDP Principal+Decision+policyDigest+filterScope，幂等六段键基座」）。
- 口径：**已有** = 基线之后已在库／已注册路由；**复用** = 已有实现，本切片只补 PEP／契约／UI；**增量** = 本切片真正新增的代码、表列或路由。
- 总原则：凡本文件前文与本节不一致处，以本节为准。已有路由不得重新注册，已有表不得重建；同一语义禁止出现第二套事实源。完成报告必须分「本轮新增」与「复用已验证」两栏。

### 14.1 逐切片「已有／增量」

| 切片 | 已有（`22c4d795` 之后落地，2026-11-17 复核） | 本切片真正增量 | 处置 |
|---|---|---|---|
| S1 资产身份／目录 | `asset_definition`（含 `tenant_id`／`status`／`current_version`）、`asset_version`（`assetId@version`、`content_digest`、`schema`／`deps`／`acl`）、`asset_dependencies`；`v1.ts:77/87/89/100/116/127` 的 `POST/GET /api/v1/assets`、`GET /api/v1/assets/:id`、`POST /api/v1/assets/:id/versions`、`.../publish`、`.../deprecate`；`list()` 已支持 `tenantId` 过滤与 keyset 游标；legacy `/assets` 在 `assets.ts:22/36/50/75`（`index.ts:116`） | PATCH 元数据、canonicalKind 服务端筛选、逐路由 PEP、`share_grant`（单写者归属待 X-1 裁定；建议 003 拥有、001 只读视图）、`asset_audit_event`（与 003 S6 AuditEvent 对齐，不另造语义） | **扩展＋补 PEP＋补契约**；不新增 `/assets` 路由族（P0-1） |
| S2 Draft／不可变版本／幂等 | `asset_drafts`（`content`／`revision`）；`asset-production.ts:558-574` 的 `/api/v1/assets/:id/drafts`（GET／POST）、`PUT .../:draftId`、`POST .../freeze`；`freezeAssetVersion()` 已做 secret 扫描、精确依赖、跨租户拒绝、环检测与 `content_digest`；`asset_evaluation_runs`；`variant.revision`（`migration-v31-asset-production.sql:13`）；`idempotency_record`（`migration-v33-sec-pdp-idempotency.sql`）与资产前缀钩子 | 版本 deprecated／replacedBy 生命周期、应用层不可变校验（无 TRIGGER 基础设施，见 P1-2）、评估分离与测试夹具 | **复用已实现冻结链＋补生命周期与测试**；不新建 `IdempotencyRecord`（P0-2） |
| S5 本体术语／映射 | `ontology_term_mappings`；`ontology-studio.ts` 18 条路由（对象类型／关系／术语映射）；`domain-studios.ts`；`knowledge-studio.ts` 23 条路由与 `knowledge_acl_rules` | 术语／关系精确版本与稳定 URI、import 闭包与环检测、映射评审状态机、KCX 原文／检索 PEP | 复用已有表与 Studio 路由，增量补服务与 PEP |
| S4 Schema 治理 | `schema_import_runs`、`studio_validation_runs`、`studio_review_decisions`；`schema-studio.ts` 9 条路由；`ontology/src/validator.ts` | 方向性兼容（backward／forward／full）、字段到精确 termVersion 绑定、异步／PARTIAL 降级、PEP | 复用已有 import／validation 存储，增量补兼容与绑定 |
| S3 Tool／Connector | `connector_metadata_snapshots`、`connector_health_snapshots`、`connector_change_proposals`、`tool_connector_bindings`、`tool_test_fixtures`（`migration-v31-studio-backends.sql`）；`connector-studio.ts` 16 条、`tool-studio.ts` 22 条路由 | secretRef 策略与掩码、discovery→proposal 采纳、风险 delta 与重评、C-8 缺失 Action 注册 | 不新建 `tool_details`／`connector_details` 等表；复用＋扩列 |
| S6 Variant | `variant`（`revision`／`status`）、`asset_version.source_variant_id`／`source_variant_revision`；`/api/v1/variants` POST／GET、`/api/v1/variants/:id/materialize`（`asset-production.ts:596`） | `/variants/:id/rebase`、冲突记录、`materializationKey` 唯一约束与确定性物化键、`variant.kind` CHECK（C-6） | 复用现有派生与物化入口，增量补 rebase／冲突 |
| S7 依赖图／影响分析 | `asset_dependencies`；`GET /api/v1/asset-dependencies`、`GET /api/v1/assets/:id/impact`；`impact()` 已能反向追溯 role_package→build_artifact→package_release→runtime_assignments | `/dependency-graph`、持久化 `ImpactAnalysis`／`ImpactAnalysisItem`、逐跳授权遍历与 5000 边截断 | 复用现有关联与 impact()，增量补图查询与分析快照 |
| S8 Candidate | `skill_regression_fixtures`、`skill_bundle`、`release_manifest`；`flywheel.ts` 旧 `/flywheel/promote`；`task_run` **无内容列** | Candidate 状态机、来源校验／脱敏／通用化／评审／回归证据／handoff；`task_run_artifact`＋`run.task.read` 属 RUN 前置卡（U-11） | 旧 flywheel 只做兼容／停用声明；S8 未获 RUN 前置前只能 E0 夹具 |

### 14.2 P0-1 关闭：路由族边界与 legacy 卡

1. 事实：legacy `/assets`（`assets.ts`，`index.ts:116`）与 canonical `/api/v1/assets`（`v1.ts`，`index.ts:136`；`asset-production.ts`，`index.ts:137`）是两套路由族。若按原设计在 `v1.ts` 注册无前缀 `/assets`，Fastify 启动即重复路由错误。
2. 本设计修订：S1 只扩展 `/api/v1/assets*`，新增共享／审计走 `/api/v1/asset-shares`、`/api/v1/asset-audit-events`；不注册任何无前缀 `/assets`。
3. 验证：2026-11-17 用项目 Node 临时脚本在同一 `Fastify` 实例依次 `registerAssets`＋`registerV1`＋`registerAssetProduction`，`app.ready()` 通过，路由树同时存在 `/assets` 与 `/api/v1/assets`，无重复路由错误。脚本未入库；结论为 E0 静态验证，未启动真实 PostgreSQL。
4. legacy `/assets` 单独列卡：[legacy-assets-deprecate-card.md](./legacy-assets-deprecate-card.md)（PROPOSED，不在 S1 实施范围，需另获 Task Order）。

### 14.3 P0-2 关闭：幂等钩子边界

1. `v1.ts:48-70` 保留旧 `request_idempotency` 的 `preHandler`／`onSend`，仅当 `isAssetRoute(req)` 为真（`/api/v1/assets` 或 `/api/v1/assets/*`）时跳过；其他路由保持原全局键空间。
2. `v1.ts:73-74` 为资产前缀注册 `assetIdempotencyPreHandler`／`assetIdempotencyOnSend`；`idempotency.ts` 使用 SEC-ADR-09 六段键 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`，`requestHash` 独立比较；历史全局 key 标 `LEGACY_QUARANTINED`、不回放。
3. `migration-v33-sec-pdp-idempotency.sql` 建 `idempotency_record`，旧 `request_idempotency`（`migration-v31.sql:103`）不改结构、不改读取路径；全平台迁移由 003 统一推进，001 只适配资产前缀（X-5）。
4. 验证：`governance/test/sec-pdp-idempotency.test.mjs` 16/16 通过（2026-11-17，项目 Node v24.19.0）；覆盖重放、异载荷 409、跨 actor／tenant、legacy 隔离、IN_PROGRESS、4xx 重试、路由模板归一，以及「非资产路由旧钩子保持生效」。
5. 未完成／不在本卡：003 enforce 波次前非资产路由仍走旧键空间（设计如此）；DB 触发器与最小权限角色属 P1-2，本卡不改。

### 14.4 U-12／C-8：未注册动作对齐（2026-12-04）

前文权限短名以本节为准。判定与替换见 `.tasks/in-progress/U-12/fix-evidence.md`。`readMetadata`、`readGraph`、`readSecretRef`、`readSourceTaskRun` 改用已登记动作；`readEvaluation`、`readEndpoint`、`highRiskApprove`、`readRuntimeReference`、`attachEvidence` 增补为 `ast.*`。短名不进别名，角色名不代替 `ast.highrisk.approve`。U-11 的产物元数据与来源撤权见 §15.7；S8 内容证据仍是 E0。

## 15. REBASE-001-003 注记（2026-12-04，HEAD 1824527）

> 只追加。不改写上文，也不改写 2026-11-17 的 FROZEN 原文。该冻结记录已经把 Dev 4 P0 与三包实施排除在冻结范围外；此排除在 HEAD `1824527d3c2dd8077c0dbaef2a2ea0df9790d598` 仍然有效。本节不是新的 FROZEN，也不是实施授权。
> 权威全文：`.tasks/in-progress/REBASE-001-003/rebase-evidence.md`。上文 §14 的行号与「名称在代码中 0 次」等句子，凡与本节冲突，实施以本节与证据文件为准。

### 15.1 真实基线

设计基线 `22c4d795` 与 Dev 工作区 `daed91a` 都是 HEAD 的祖先，间隔分别为 497 与 411 个提交。§14 的复核点 `97b9cf0` 也已是祖先。当前装配以 `governance/src/index.ts` 为准：`registerV1` 148 行，`registerAssetIdentityRoutes` 154 行。

### 15.2 依赖位置

003 契约先行（Action、Principal/Decision、幂等六段键、PEP）。001 只适配资产域。002 在 001 的闭包 API 与 003 的许可之后组包。U-11 的 RUN 卡与 U-12 的注册表写入保持 OPEN，不计入三包实施完成度。

### 15.3 本包处置

- **U-01**：只扩展已有 `/api/v1/assets*`、`/api/v1/asset-shares`、`/api/v1/asset-audit-events`。不在 `v1.ts` 注册无前缀 `/assets`。legacy `/assets` 留在 deprecate 卡。
- **U-02 / 幂等**：权威是 `idempotency.ts` 的六段键，归属 003。001 只覆盖 `/api/v1/assets`、`/api/v1/asset-shares`、`/api/v1/asset-versions`。不得再扩大前缀，不得新建第二张幂等表。同键同体回放并带 `x-idempotency-replayed`；异体 `409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`；进行中 409；旧 `request_idempotency` 键隔离且不回放。其余 POST 保持旧全局键。
- **U-03**：新迁移只许登记进 `migrations.mjs` 的 `.sql`，且能被 `migrate-up.mjs` 按 `;` 切分。不写函数体或 `DO $$`。
- **U-04**：测试放在 `governance/test/*.test.mjs`，浏览器用 `scripts/test-ui-runtime.mjs`。不放进 `src`。
- **U-05**：一期只承诺 L1，API 拒绝改写已冻结内容（已存在版本 `409 ASSET_VERSION_ALREADY_EXISTS`）。L2 数据库不可变约束是 DBA 专项。不得写成「资产在数据库层不可变」。`content_digest` 目前只是 `TEXT NOT NULL`。
- **U-06**：草稿表（`ontology_term_mappings`、`schema_import_runs`、`tool_connector_bindings`、`skill_regression_fixtures`）与已存在的冻结表（`ontology_terms`、`schema_imports`、`tool_runtime_bindings`、v45–v47）不互相克隆。`share_grant` 的唯一写入点是 `assets/share-grant-service.ts`。禁止同语义第三张表。
- **U-08**：`resolveRoleClosure` 就是 `POST /api/v1/asset-versions/batch-consume-check`（`role-closure-service.ts`）。它只解析闭包。`ast.version.consume` 由 SEC PEP 决定。代码里的「S7 本地授权、不接 003 PDP」是实施缺口，本地过滤不能写成许可。
- **U-11**：没有 `task_run_artifact`。`input`/`result` JSONB 不是授权产物库。S8 只用固定夹具，证据级别 E0。RUN 卡保持 OPEN，本注记不下发。
- **U-12 / C-8**：`readMetadata`→`ast.asset.read`；`readEvaluation` 提案 `ast.evaluation.read`；`readEndpoint` 提案 `ast.connector.readendpoint`；`readSecretRef`→`sec.secretref.read`（解析用 `sec.secret.resolve`）；`highRiskApprove`→`sec.approval.decide`；`readRuntimeReference`→`ast.version.readreferences`；`readSourceTaskRun` 的元数据用 `run.task.read`，产物字节不在该动作内；`attachEvidence` 提案 `ast.candidate.attachevidence`；`readGraph`→`ast.dependency.readgraph`。禁止宽泛读白名单。注册表文件本单不改。
- **C-1**：新 id 为 `${assetId}@${version}`。`^av_` 不再用于新写入。
- **C-2**：`version` 为 TEXT。新写入应当是 `^\d+\.\d+\.\d+$`。已存非 semver 文本保持可读。不增加整数列。
- **C-3**：API 枚举 `ACTIVE`/`DEPRECATED`。`asset_definition.status` 保持小写并做映射。`asset_version` 路径已使用大写 `DEPRECATED`。
- **C-4**：保持 `^tenant_` / `^asset_`。Demo 里的 `tenant-A` / `asset-A` 不能当夹具。
- **C-5**：资产 canonicalKind 为 `skill`、`tool`、`ontology`、`knowledge`、`preset`、`agent`、`dataProduct`、`schema`、`context`。`prompt` 只属于 variant。
- **C-6**：`variant.kind` 保持 `skill`/`prompt`。Tool 派生不进入一期验收。
- **C-7**：注册表是 `aliases-v2`。条数以 `action-registry.json` 与架构文 `rs0-registry-citation` 的机读对照为准（188 条动作，其中 `ast.*` 49 条）。`architecture-design-package.md:295` 的 `aliases-v1` 保留为历史句子，不改写。
- **C-9 / C-10**：003 的 12 字段 Principal 与 Decision 是唯一请求对象。闭包契约的 `principalSchema` 是 `principalSummary` 投影，`authority.decisionSchema` 是 `decisionSummary` 投影。`aclDecisions` 是另一投影 `$defs.aclDecision`，必填 `versionId`、`action`、`effect`、`reasonCode`、`decisionId`。这些投影都不能提交给 PEP。
- **A-1**：共享申请只允许 `ast.version.read` 与 `ast.content.read`。`ui-preview.md` 第 91、119、121 行的四动作与 `asset.<noun>.<verb>` 被本节取代。UI 只展示可申请动作；API schema 拒绝超范围动作；PEP 独立校验。UI 隐藏不是安全措施。API 校验不能替代 PEP。
- **A-4**：DRAFT-ARC-01～10 保持 OPEN。转正或归档由 Human 裁定。03T、05、10 的 S3 部分转正前需要 SEC-03 字段，本单不补、不代决。

### 15.4 本包兼容性

全表在证据文件 §5。本包实施时采用该表，不另写一套。要点：不新增无前缀路由；不改变非资产 POST 的旧幂等；L1 不改已发布 digest；S8 不读真实产物；新版本 id 不改写 RolePackage 里已存的 versionId；共享不因 UI 文案扩大 Grant。

### 15.5 本包验收证据要求

全表在证据文件 §6。实施卡必须留下修正前失败与修正后通过的记录、跨域契约脚本输出、API/DB diff、负向权限（未登记动作 403、隐藏动作直调 403）、以及实施提交 SHA。本注记不填写这些结果。契约脚本本单 **NOT RUN**，因为它们会改写冻结的场景报告。

### 15.6 本包状态

U-01～U-06、U-08、U-11 的 E0 约束、U-12 的映射、C-1～C-10、A-1 为 **REBASED**。U-11 的 RUN 卡与 U-12 的注册表写入为 **OPEN**。A-4 为 **OPEN**。没有 IMPLEMENTED、VERIFIED 或 ACCEPTED。REBASED 不等于已实施。测试 PASS 不等于 Human 验收。

### 15.7 U-11 RUN 卡实施（2026-12-04）

本节只追加。上文 §15.6 仍是 Rebase 当时的快照。

U-11 的 RUN 卡在本分支落地为 **IMPLEMENTED**（代码与隔离库测试已完成）。不是 VERIFIED，也不是 ACCEPTED。U-12 注册表写入仍是 OPEN。S8 内容证据保持 E0。

- 新迁移 `governance/db/migration-v65-task-run-artifact.sql`：`task_run_artifact(run_id, digest, ref, retention, classification)` 与撤权行 `task_run_source_grant`。不改 `task_run` 既有列，不把 `input`/`result` 当作授权产物。
- `GET /api/v1/task-runs/:id/artifacts` 使用已登记的 `run.task.read`，只返回 digest／retention／classification。`ref` 与产物字节 403。提案 `run.artifact.read` 未登记、未调用。
- `POST /api/v1/task-runs/:id/source-revocation` 使用已登记的 `run.task.control`。撤权后相关 Candidate 进入 `BLOCKED`，Handoff 与再次创建不再放行。`task_run.status` 与 `result` 不变。
- 证据：`.tasks/in-progress/U-11/`。

### 15.8 U-12／C-8 注册表写入（2026-12-04）

本节只追加。§15.6 与 §15.7 里「U-12 仍是 OPEN」是合并前的快照。

U-12 的注册表写入在本分支落地为 **IMPLEMENTED**。不是 VERIFIED，也不是 ACCEPTED。

- 5 条独立权限已写入 `.tasks/review/EAAGP-003/action-registry.json`：`ast.evaluation.read`、`ast.connector.readendpoint`、`ast.highrisk.approve`、`ast.impact.readruntimereference`、`ast.candidate.attachevidence`。
- 短名不是别名。`readGraph` 使用已登记的 `ast.dependency.readgraph`。
- 证据：`.tasks/in-progress/U-12/`。
