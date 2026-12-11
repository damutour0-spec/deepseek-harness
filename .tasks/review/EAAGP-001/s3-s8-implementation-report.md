# EAAGP-001 S3～S8 实施报告

- 日期：2026-11-19（Asia/Shanghai）
- 执行者：Full-stack Developer Agent
- 工作分支：`feat/eaagp001-ontology-skill`
- 读取时 HEAD：`f2cb80b0cdaf3bb6ffeb4ab9efe2674391ed5f47`
- 设计依据：`.tasks/review/EAAGP-001/implementation-slices.md` S3～S8、`data-contracts.schema.json`、`adr-contract-drafts.md`、`architecture-design-package.md`
- 边界：只修改 `governance/` 与 EAAGP-001 文档；**未 commit/push**；未修改 `console/`、`node-agent/`、`ontology/`；未改契约方向
- 前置：S1（资产身份／目录／ShareGrant／审计）、S2（版本生命周期／冻结链／canonical 幂等）已完成

## 1. 结论

S3～S8 六个切片均已按依赖顺序落地**后端资产治理闭环**：迁移、Service、`/api/v1` 路由、资产审计、E0 固定夹具测试与回滚说明。S3 复用既有 Connector／Studio 表扩列而不建第二套事实源；S4 复用 S5 精确术语版本；S6 复用既有 Variant 创建／物化入口；S7 复用 `asset_dependencies`／RolePackage 链；S8 不把旧 `/flywheel/promote` 认定为合规 Candidate。

**未交付**：Console／浏览器 UI、真实 Connector／DSH／TaskRun 内容链（U-11）、EAAGP-003 PDP 逐路由接线、生产库迁移执行。这些在 §5 `NOT RUN` 明列，不升级为验收结论。

## 2. 逐切片交付

### S3 Tool／Connector（AST-004）

**新增源码**：`governance/src/tools/`
- `tool-service.ts`：Tool 详情、版本固定 `runtimeBinding`、风险级别、评估记录。
- `connector-service.ts`：Connector 详情／更新、secretRef 掩码、风险提升触发重评。
- `secret-policy.ts`：只接受 `vault://`／`secret://`／`env://`／`kms://`；私钥／`sk-`／JWT／长随机串拒绝；对外只返回掩码。
- `discovery-service.ts`：E0 固定夹具发现、快照 diff、自动生成 ChangeProposal；`mode=live` 显式 501。
- `proposal-service.ts`：建议详情与人工采纳；采纳只创建 `asset_drafts`，不创建 AssetVersion；HIGH 风险需管理员；重复采纳幂等。
- `reevaluation-service.ts`：Connector 级／Tool 级评估失效，写 ADR 形状失效事件（`versionId/reasonCode/previousEvaluationId/inputDigest/requiredAction`）。
- `health-service.ts`：config／connectivity／auth／capability／runtime 分层健康；无 runtime 证据一律 UNKNOWN。
- `routes.ts`：`/api/v1/tools/:id/*`、`/api/v1/connectors/:id/{details,secret-policy,health-layers,discovery-runs}`、`/api/v1/discovery-runs/:id`、`/api/v1/proposals/:id[/accept]`。

**数据**：`migration-v39-tool-connector-s3.sql`
- `connector` 扩列（tenant／secret_ref／endpoint_ref／data_scope／risk_level／revision 等，`secret_ref` 已由 studio-backends 建列）；
- `tool_runtime_bindings`（版本固定绑定，唯一 `(tool_version_id, connector_id, input_digest)`）；
- `connector_discovery_runs`、`connector_change_proposals` 扩列（risk delta／suggestedAction／acceptedDraftId／validationId 等）；
- `asset_health_snapshots`（分层快照；与既有 `connector_health_snapshots` 单层连接器健康并存）。

**E0 测试**：`governance/test/asset-tool-connector-s3.test.mjs` 7/7 PASS（掩码、秘密原文拒绝、跨租户 404+审计、HIGH 风险审批、发现→建议、采纳只建 Draft、重评、分层健康、live 501）。

### S5 本体（AST-006，先于 S4）

**新增源码**：`governance/src/ontologies/`
- `ontology-service.ts`：本体详情／命名空间／URI 校验、跨租户可见性。
- `term-service.ts`：精确版本术语、stable URI 与 version URI 分离、deprecated＋replacedBy 无环、`resolveTermVersion` 供 S4。
- `relation-service.ts`：domain／range／cardinality 校验、层级关系成环 409 带路径。
- `import-closure.ts`：root→imports 闭包、环路径、跨租户 import ShareGrant。
- `mapping-service.ts`：PENDING／REVIEWED／REJECTED 状态机、`mappingRevision` 乐观锁、追加评审、`assertMappingReviewed` hard 依赖门禁。
- `candidate-service.ts`：自动候选只写弱建议；人工采纳只创建 PENDING mapping。
- `routes.ts`：`/api/v1/ontologies*`、`/ontology-terms/:id`、`/ontology-mappings/:id`。

**数据**：`migration-v40-ontology-s5.sql`
`ontology_details`、`ontology_terms`、`ontology_relations`、`ontology_imports`、`ontology_mappings`、`ontology_mapping_reviews`、`ontology_candidate_suggestions`；与既有 `ontology_term_mappings`（草稿级）语义分离。

**E0 测试**：`governance/test/asset-ontology-s5.test.mjs` 7/7 PASS。

### S4 Schema（AST-005）

**新增源码**：`governance/src/schemas/`
- `validator.ts`：版本化 JSON Schema 子集校验；不支持关键字显式记录，不静默忽略。
- `compatibility-checker.ts`：backward／forward／full 方向矩阵、结构化 `pathDiff`、双方向布尔与 `reasonCode`；`integer` 视为 `number` 子类型。
- `import-resolver.ts`：精确版本 import 闭包、环路径、跨租户 ShareGrant。
- `schema-service.ts`：创建 Schema（复用 `freezeAssetVersion`）、新增版本、import 固定、详情。
- `field-binding-service.ts`：`sourcePath`＋exact `termVersionId`；换绑 revision；废弃术语 warning。
- `validation-service.ts`：同步／异步（>200 字段）验证；PARTIAL（validatorVersion 不匹配、不支持关键字、import partial、截断）；FAILED（非法文档／执行失败）；历史不可覆盖。
- `routes.ts`：`/api/v1/schemas*`、`/api/v1/validations/:id`。

**数据**：`migration-v44-schema-s4.sql`（因并行 EAAGP-003 已占用 v41～v43，本卡改用 v44）
`schema_details`、`schema_imports`、`schema_validations`（含 `requested_validator_version`）、`schema_field_bindings`。

**E0 测试**：`governance/test/asset-schema-s4.test.mjs` 7/7 PASS，覆盖同一变更双向不同结论、import 环、字段绑定、异步、PARTIAL／FAILED、历史不可覆盖、跨租户 404。

### S6 Variant（AST-007）

**新增源码**：`governance/src/variants/`
- `canonical-overlay.ts`：递归排序规范化、白名单、安全字段禁写、deep merge、overlay diff。
- `variant-service.ts`：same-asset／kind／白名单／parent digest；编辑 revision 乐观锁；diff；详情含 revisions／conflicts／materializations。
- `rebase-service.ts`：base／ours／theirs 三方 merge、结构化冲突 409、OURS／THEIRS／CUSTOM resolutions、显式 parent 变更。
- `materialization-service.ts`：`materializationKey = sha256(tenantId, parentDigest, variantRevision, canonicalOverlay, mergeRules, materializerVersion)`；唯一键＋重试，同输入返回同一 outputVersion。
- `routes.ts`：`GET/PUT /variants/:id`、`/diff`、`/rebase`。

**修改共享入口**（设计明确要求）：
- `governance/src/v1.ts`：`POST /api/v1/variants` 改调 `createVariant`，错误码保持 S2 兼容。
- `governance/src/asset-production.ts`：`POST /api/v1/variants/:id/materialize` 改调 `materializeVariant`，冻结仍用 `freezeAssetVersion`，保持秘密扫描／精确依赖／digest。

**数据**：`migration-v45-variant-s6.sql`
`variant.kind/parent_digest/base_overlay/allowed_fields/materializer_version/conflict_status` 回填；`variant_revisions`、`variant_conflicts`、`variant_materializations`（`materialization_key UNIQUE`）。

**E0 测试**：`governance/test/asset-variant-s6.test.mjs` 5/5 PASS（含并发编辑、rebase 冲突与解决、重复/并发物化、materializerVersion 变化、parent 废弃）。

### S7 依赖图与影响分析（AST-008）

**新增源码**：`governance/src/dependencies/`
- `dependency-service.ts`：hard／weak／derived 边、历史 `uses` 读取归一、批量可见性、成环 warning。
- `closure-service.ts`：逐跳授权的依赖图／闭包、depth／nodes／edges 预算、持久化 Closure、读取时重过滤。
- `cycle-detector.ts`：可见子图 DFS、完整闭合路径、hard／weak／derived 分类。
- `compatibility-aggregator.ts`：聚合 S4 `schema_validations`，无证据即 UNKNOWN。
- `recommendation-engine.ts`：none／review／suggestReevaluate／suggestUpgrade 等建议，只建议不执行。
- `impact-analysis-service.ts`：异步 direct／indirect／runtime 分析、RolePackage→Artifact→Release→Assignment 末端、只读证据、读取时按授权过滤。
- `routes.ts`：`/api/v1/dependencies`、`/dependency-graph`、`/dependency-graph/cycle-detection`、`/dependency-closures/:id`、`/impact-analyses`。

**数据**：`migration-v46-dependency-s7.sql`
`asset_dependencies` 扩列；`dependency_closures`、`impact_analyses`、`impact_analysis_items`。

**E0 测试**：`governance/test/asset-dependency-s7.test.mjs` 5/5 PASS（隐藏节点 partial、截断、Closure 复读、hard 环、direct／indirect／runtime 与兼容证据、只读无副作用、跨租户 404）。

### S8 TaskRun Candidate（AST-009）

**新增源码**：`governance/src/candidates/`
- `source-verification.ts`：TaskRun 头字段派生 `sourceDigest`、租户链校验、撤权／digest 变化检测；明确标注 TaskRun 无内容列（U-11）。
- `candidate-service.ts`：Candidate CRUD、来源幂等、门禁对象、BLOCKED、读取刷新来源。
- `transformation-service.ts`：SANITIZE（密钥移除、PII 屏蔽）／GENERALIZE（tenant／user／TaskRun／asset 占位符）；输入同 digest 幂等。
- `review-service.ts`：绑定 candidateRevision 的追加评审、旧 revision 409。
- `regression-evidence.ts`：E0／E1／E2 标签、外部调用事实、E0／E2 冲突拒绝。
- `handoff-service.ts`：五门禁、只创建普通 `asset_drafts`、不创建 Version／Release、重复 Handoff 幂等、来源撤权 BLOCKED。
- `candidate-workspace.ts`：只读工作区时间线，`legacyFlywheelEquivalent=false`。
- `routes.ts`：`/api/v1/candidates*`。

**数据**：`migration-v47-candidate-s8.sql`
`asset_candidates`（状态词表以数据契约为权威）、`candidate_transformations`、`candidate_reviews`、`candidate_regression_evidence`、`candidate_handoffs`。

**E0 测试**：`governance/test/asset-candidate-s8.test.mjs` 6/6 PASS（来源幂等、门禁、脱敏/通用化、评审冲突、证据标签、Handoff、撤权、跨租户）。

## 3. 公共实现

- `governance/src/slices/shared.ts`：租户 scope／事务／审计／输入校验／精确版本可见性／资产归属 404 投影。
- `governance/src/assets/identity.ts`：仅**扩展** `ASSET_ACTIONS` 常量引用 action-registry 已登记的 canonical Action（未新增动作）。
- `governance/src/index.ts`：挂载六个切片路由；新增 Migration 登记到 `governance/db/migrations.mjs`。
- 所有写操作在业务事务内写 `asset_audit_event`；拒绝路径复用 S1 `assetRouteHandler`（404 + `requestId` + 本地 `decisionId`）。
- **契约方向未改**：未新增/重定义 Principal、Decision、AuditEvent、ShareGrant、Candidate、ImpactAnalysis 字段；`decisionId` 仍明确为本地 scope 守卫证据，不冒充 003 PDP Decision。

## 4. 验证（实际执行，项目 Node `C:\Program Files\nodejs\node.exe`）

| 项 | 命令 | 结果 |
|---|---|---|
| tsc | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`（workdir `governance`） | **0 error**（2026-11-19） |
| S1／S2 回归 + S3～S8 定向 | `node --import tsx --test --test-concurrency=1 test/asset-routes-s1.test.mjs test/asset-version-lifecycle.test.mjs test/asset-tool-connector-s3.test.mjs test/asset-ontology-s5.test.mjs test/asset-schema-s4.test.mjs test/asset-variant-s6.test.mjs test/asset-dependency-s7.test.mjs test/asset-candidate-s8.test.mjs` | **52/52 PASS，exit 0**（日志 `governance/.tmp/asset-s3s8-targeted-20261119.log`，≈358s） |
| 新增切片测试 | §2 各文件单独执行 | S3 7/7、S5 7/7、S4 7/7、S6 5/5、S7 5/5、S8 6/6 |
| Migration 重放 | 每个测试 `before` 都以 `db/migrations.mjs` 全量重放（含 v39、v40、v44～v47）于 embedded PostgreSQL 18.4 | 全部通过（E0 真实 PG） |
| governance 全量 | `node --import tsx --test --test-concurrency=1 test/*.test.mjs` | **764 tests / 763 PASS / 1 FAIL**；唯一失败为并行 EAAGP-002 的 `test/rbr-role-definition-pg.test.mjs`（单独重跑同样失败，见 §4.1） |
| 组合路由烟雾（E0 静态） | 临时脚本在同一 Fastify 实例挂载 S1～S8 路由并 `app.ready()` | 通过；无重复路由（99 行路由树），脚本未入库 |

### 4.1 governance 全量回归

- 命令：`node --import tsx --test --test-concurrency=1 test/*.test.mjs`（**必须 1 并发**；默认并发 initdb 会卡死）
- 日志：`governance/.tmp/asset-s3s8-full-20261119.log`
- 结果：`tests 764 / pass 763 / fail 1 / duration 1545s`，exit 1。
- 唯一失败：`test/rbr-role-definition-pg.test.mjs` → `B migration: RoleDefinition gains definition_json/revision/history; no closure/frozen columns or tables`。
  - 单独执行同一文件仍为 `12/13 PASS`（同一断言失败），证明**不是 S3～S8 引入的回归**；
  - 该文件属 EAAGP-002 在途工作（`role_definition` 迁移与夹具），本卡未修改 `role_definition`／`v37-rbr-role-definition`／该测试；
  - 本轮新增／修改的 8 个资产测试文件全部通过：定向合计 **52/52 PASS**，其中 S3 7/7、S5 7/7、S4 7/7、S6 5/5、S7 5/5、S8 6/6，S1 6/6、S2 9/9 回归通过。

## 5. NOT RUN / 未覆盖

| 项 | 原因 |
|---|---|
| Console／浏览器 E2E（S3～S8 所有 UI 路由、AssetPages 注册、Studio 页面） | 本卡负责目录只有 `governance/`；`console/src` 未修改 |
| EAAGP-003 PDP 逐路由接线（`ast.*` 送 PDP 求值） | 属 003 S2 波次；本卡只做租户 scope + ShareGrant + 本地守卫 |
| 真实 Connector／DSH 发现、健康探测、Tool 运行时调用（E2） | 外部环境未提供；本卡只交 E0 固定夹具，`live` 显式 501 |
| TaskRun 真实内容证据（`task_run_artifact`／`run.task.read`，U-11） | 前置卡未交付；本卡 `sourceDigest` 只覆盖 TaskRun 头字段，内容摘要标 E0 |
| S5 Knowledge 文档／快照原文 PEP、检索 principal 改造 | Knowledge Studio 不在本卡改动范围；S5 只交本体精确版本 |
| DB 不可变触发器／PL/pgSQL 约束 | 共享 Migration runner 按 `;` 切分，不能承载 PL/pgSQL；引用保护在 Service 层，S2 已同口径 NOT RUN |
| S7 跨租户 runtime 末端（外部租户 RolePackage/Assignment） | 本卡 runtime 链按 root 租户过滤，跨租户 runtime 影响未联调；保留 NOT RUN |
| 生产 PostgreSQL 迁移执行、生产容量（5000 边以上真实压测） | 未部署；测试只覆盖固定夹具与 `maxEdges=2` 截断 |
| 真实企业 SSO／企业微信身份链路 | 测试使用 `x-test-auth` 固定夹具 |
| 旧 `/flywheel/promote` 的停用与兼容调用方迁移 | 本卡只声明不等同新 Candidate；停用需独立 Task Order |

## 6. 回滚

1. 从 `governance/src/index.ts` 移除 `registerToolConnectorRoutes`／`registerOntologyGovernanceRoutes`／`registerSchemaGovernanceRoutes`／`registerVariantGovernanceRoutes`／`registerDependencyGovernanceRoutes`／`registerCandidateGovernanceRoutes` 调用（以及对应 import）。
2. 回退 `governance/src/v1.ts` 的 Variant 创建与 `governance/src/asset-production.ts` 的物化入口到 S2 版本。
3. 从 `governance/db/migrations.mjs` 移除 `migration-v39`、`v40`、`v44`～`v47`；已执行环境按 expand 只增列/表处理，**不 DROP** 审计、评审、证据与已创建 Draft。
4. 各切片业务回滚按 `governance/docs/asset-s3-s8-slices.md` §4：S3 禁用 discovery；S4 关闭验证/绑定写入口但不回退“默认兼容”；S5 关闭专业写入口；S6 禁用新写与物化；S7 停止新分析并只读保留快照；S8 禁用 Candidate 与 Handoff，不恢复旧 flywheel 直写。
5. 已错误授权的 ShareGrant 立即逻辑撤销并 roll-forward 修复；不删除审计与历史 digest。

## 7. 并行工作区说明

本工作区同时存在其他 Agent 的 EAAGP-002／003 在途修改（如 `action-execution.ts`、`offline-lease.ts`、`audit-chain.ts`、`export-job.ts`、`route-security.ts` 扩列、`migration-v41-sec-action-execution.sql`～`v43-audit-export.sql`）。本卡：
- **未修改**上述文件；`index.ts` 只在既有挂载序列末尾追加六条 import／register；
- Migration 编号避让为 v39、v40、v44～v47，未与 v41～v43 冲突；
- `tsc` 与定向回归包含这些并行模块的编译与加载，结果 0 error／52 PASS。

## 8. 完成判据对照

| 切片 | 完成判据 | 本轮状态 |
|---|---|---|
| S3 | AC-TOOL／AC-CONNECTOR／AC-SECRET；E2 真实消费 | E0 通过；E2 **NOT RUN** |
| S4 | AC-SCHEMA 方向矩阵／越权／规模／浏览器 | 后端方向矩阵／越权／规模（截断）通过；浏览器 **NOT RUN** |
| S5 | AC-ONT／AC-STUDIO-AUTH | 后端 AC-ONT 通过；Studio 前端 **NOT RUN** |
| S6 | AC-VARIANT／AC-MATERIALIZE／并发与越权 | E0 通过（含并发物化）；浏览器 **NOT RUN** |
| S7 | AC-GRAPH／AC-IMPACT／授权／降级／无副作用 | 后端通过；浏览器列表降级／002 末端联调 **NOT RUN** |
| S8 | AC-CANDIDATE／AC-STUDIO-CONCURRENCY／权限与交接 | 后端门禁与交接通过；真实 TaskRun／Studio 并发 UI **NOT RUN** |
