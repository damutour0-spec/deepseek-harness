# EAAGP-001 S3～S8 资产类型治理实施说明（governance）

- 日期：2026-11-19（Asia/Shanghai）
- 执行者：Full-stack Developer Agent
- 设计依据：`.tasks/review/EAAGP-001/implementation-slices.md` S3～S8、`data-contracts.schema.json`、`adr-contract-drafts.md`、`architecture-design-package.md`
- 边界：只改 `governance/`；不改契约方向；**未 commit/push**
- 前置：S1（资产身份／目录／ShareGrant／审计）、S2（版本生命周期与冻结链）已完成

> 本文件是后端切片说明。`console/src` 不在本次负责目录内，所有 Console／浏览器用例标 `NOT RUN`；
> 真实 Connector／DSH／TaskRun 内容链、企业身份与生产库标 `NOT RUN`。

## 1. 切片与交付

| 切片 | 服务模块 | 迁移 | 主要路由 |
|---|---|---|---|
| S3 Tool／Connector | `src/tools/{tool,connector,secret-policy,discovery,proposal,health,reevaluation}-service.ts`、`routes.ts` | `migration-v39-tool-connector-s3.sql` | `/api/v1/tools/:id/{details,bindings,evaluations,reevaluate,reevaluations,health,health-checks}`；`/api/v1/connectors/:id/{details,secret-policy,health-layers,discovery-runs}`；`/api/v1/discovery-runs/:id`；`/api/v1/proposals/:id`、`.../accept` |
| S5 本体 | `src/ontologies/{ontology,term,relation}-service.ts`、`import-closure.ts`、`mapping-service.ts`、`candidate-service.ts`、`routes.ts` | `migration-v40-ontology-s5.sql` | `/api/v1/ontologies*`（terms／relations／imports／import-closure／mappings／candidate-suggestions）、`/api/v1/ontology-terms/:id`、`/api/v1/ontology-mappings/:id` |
| S4 Schema | `src/schemas/{schema,validator,compatibility-checker,import-resolver,field-binding,validation}-service.ts`、`routes.ts` | `migration-v44-schema-s4.sql` | `/api/v1/schemas*`（imports／validate／field-bindings）、`/api/v1/validations/:id` |
| S6 Variant | `src/variants/{variant,rebase,materialization,canonical-overlay}.ts`、`routes.ts` | `migration-v45-variant-s6.sql` | 既有 `POST /api/v1/variants`、`POST /api/v1/variants/:id/materialize` 接入；新增 `GET/PUT /api/v1/variants/:id`、`.../diff`、`.../rebase` |
| S7 依赖图／影响 | `src/dependencies/{dependency,closure,cycle-detector,compatibility-aggregator,recommendation-engine,impact-analysis}`、`routes.ts` | `migration-v46-dependency-s7.sql` | `/api/v1/dependencies`、`/dependency-graph`、`/dependency-graph/cycle-detection`、`/dependency-closures/:id`、`/impact-analyses` |
| S8 Candidate | `src/candidates/{candidate,source-verification,transformation,review,regression-evidence,handoff}`、`candidate-workspace.ts`、`routes.ts` | `migration-v47-candidate-s8.sql` | `/api/v1/candidates*`（transform／review／regression-evidence／handoff／reverify／workspace） |

公共：`src/slices/shared.ts`（租户 scope、事务、审计、输入校验、精确版本可见性），复用 S1 `identity.ts`／`access.ts`／`audit-service.ts`。

## 2. 关键口径

### S3 Tool／Connector
- Connector 只存 `secretRef`（`vault://`／`secret://`／`env://`／`kms://`）；API 只返回掩码与 `secretMaterialStored=false`，`endpoint` 原文不返回。
- 请求体出现私钥／`sk-`／JWT／`secretValue` 等原文 → 422 `SECRET_MATERIAL_FORBIDDEN`。
- Tool `runtimeBinding` 固定到 Tool 精确版本 + Connector + Schema 精确版本；HIGH 风险绑定/评估需 admin／tenant-admin。
- 发现只接受 E0 固定夹具（`externalSystemCalled=false`），`mode=live` 显式 501；采纳只创建普通 `asset_drafts`，不创建 AssetVersion。
- 风险提升/secretRef 变化使 Tool 评估 `INVALIDATED` 并追加 `ast.tool.evaluate` 审计；重评需新的 PASSED 评估。

### S5 本体
- `stableUri` 跨版本稳定，`versionUri = stableUri + ':' + version` 全局唯一；重复版本 409。
- import 闭包按 root→imports 顺序；成环 400 带完整 `cyclePath`；跨租户 import 需有效 ShareGrant。
- 关系约束 domain／range／cardinality；`subClassOf`／`partOf` 成环 409 带路径。
- mapping 新建永远 PENDING；`hardReferenceAllowed` 仅 REVIEWED 为 true；评审绑定 `mappingRevision`（旧 revision 409）。
- 术语 deprecated 必须有同本体、未废弃、无环替代；历史 mapping 保留。
- 自动候选只写 `ontology_candidate_suggestions`；人工采纳也只创建 PENDING mapping。

### S4 Schema
- 兼容语义：`backward` = 候选能读基线数据；`forward` = 基线能读候选数据；`full` = 两者。
- 同一变更方向不同结论（测试覆盖）：新增 optional 双向兼容；新增 required backward 不兼容／forward 兼容；`number→integer` backward 不兼容／forward 兼容；删除 required backward 兼容／forward 不兼容。
- `pathDiff` 为结构化 JSON Pointer（`$.properties.age` 等）+ `reasonCode` + 双向布尔。
- import 只到精确版本+digest；环 400；跨租户 import 需 ShareGrant。
- 字段绑定 = `sourcePath` + exact `termVersionId`（version URI）；换绑必须带 `revision`；废弃术语返回 warning 不阻断。
- validator 版本不匹配、不支持关键字（`oneOf` 等）、import 闭包 partial、超大输入 → 显式 `PARTIAL`/`truncated`；非法 Schema 文档 → `FAILED` + `SCHEMA_DOCUMENT_INVALID`。
- 字段数 > 200 走异步：返回 PENDING，轮询 `GET /validations/:id`。

### S6 Variant
- same-asset、kind 仅 skill／prompt、parent 精确且未废弃；overlay 顶层白名单 + 安全字段禁写。
- 编辑 `revision` 乐观锁；旧 revision 409 返回 `currentRevision`。
- 三方 rebase：base=旧 parent overlay，ours=当前 overlay，theirs=新 parent overlay；冲突 409 返回 path/base/ours/theirs；`resolutions` 支持 OURS／THEIRS／CUSTOM。
- 物化键 = `sha256(tenantId, parentDigest, variantRevision, canonicalOverlay, mergeRules, materializerVersion)`；唯一约束保证同输入同 outputVersion，重复/并发返回 `reusedExistingResult=true`；materializerVersion 变化产生新 key 与新版本。
- parent 变更只能通过 rebase 显式发生。

### S7 依赖图／影响
- 边关系 hard／weak／derived；历史 `uses` 读取时按 required 归一，不重写。
- 图按授权逐跳扩展：隐藏节点不返回、不计数，`partial=true`；depth／maxNodes／maxEdges 超限 `truncated=true`。
- 环检测返回完整闭合路径与 `cycleType`（含 hard 即 hard）。
- 影响分析只读：direct／indirect／runtime（RolePackage→Artifact→Release→Assignment）；聚合 S4 `validationId`；INCOMPATIBLE → `suggestReevaluate`，UNKNOWN → `review`；`safeToProceed=false`。
- 读取时再次按当前授权过滤 items；不自动升级/发布。

### S8 Candidate
- Candidate 独立对象，来源为 TaskRun 头字段派生 digest；`source_task_run` 内容列属 U-11，本轮内容摘要来自 E0 夹具并标记 `contentEvidenceLevel=E0`。
- 门禁：sourceAuthorized／sanitized／generalized／reviewed／regressed；Handoff 缺门禁 400 `CANDIDATE_GATE_INCOMPLETE`。
- 脱敏移除密钥、屏蔽 PII；通用化替换 tenant／user／TaskRun／asset 标识；原文 `sourceSnapshot` 永不返回。
- 评审绑定 `candidateRevision`，旧 revision 409，评审历史追加。
- E0 必须 `externalSystemCalled=false`＋`modelInvoked=false`；E2 必须真实外部调用；标签冲突 422。
- Handoff 只创建普通 `asset_drafts`，不创建 AssetVersion／Release；`productionReleased=false`；重复 Handoff 返回同一 draft。
- 来源 revoked／digest 变化／失权 → BLOCKED 且拒绝 Handoff。旧 `/flywheel/promote` 不等同新 Candidate（`legacyFlywheelEquivalent=false`）。

## 3. 鉴权与审计

- 租户只从 `req.auth` 派生；写操作要求 human 主体；跨租户不可见统一 404 + `asset_audit_event` DENY。
- 动作使用 action-registry 已登记的 canonical Action（`ast.tool.evaluate`、`ast.connector.discover`、`ast.schema.validate`、`ast.ontology.*`、`ast.variant.*`、`ast.dependency.readgraph`、`ast.impact.*`、`ast.candidate.*`），未新增动作。
- 成功写操作在业务事务内追加 `asset_audit_event`；审计失败回滚业务写入。
- 本卡不接 EAAGP-003 PDP 逐路由求值（属 003 S2 波次）；拒绝响应中的 `decisionId` 仍是本地 scope 守卫证据。

## 4. 回滚

1. 从 `src/index.ts` 移除 `register*GovernanceRoutes`／`registerToolConnectorRoutes` 调用，回退 `v1.ts` 与 `asset-production.ts` 的 Variant 入口改动；
2. `db/migrations.mjs` 移除 v39～v47 中对应文件；已执行环境按 expand 只增列/表处理，不 DROP；
3. S3：禁用 discovery／live 调用，保留只读元数据与审计；泄露凭证走独立作废流程。
4. S4：关闭新验证/绑定写入口，保留历史 `schema_validations` 证据；不得回退为“默认兼容”。
5. S5：关闭新专业写入口，保留评审事件与版本；检索/原文权限修复不得回退为请求体 principal。
6. S6：禁用新 Variant 写与物化，保留既有 Variant／版本；错误物化版本 deprecated 而非删除。
7. S7：停止新分析任务，只读保留历史快照；图 API 可切受限同步模式，但不得恢复全表未授权读取。
8. S8：禁用 Candidate 创建与 Handoff，保留来源、评审、证据与已创建 Draft；不得回退为旧 `/flywheel/promote` 直接写生产 Skill。

## 5. 配置开关（本卡）

| 变量 | 默认 | 说明 |
|---|---|---|
| `AUTH_DISABLED` | 未设置 | 仅本地开发；生产由 `production-config` 禁止 |
| 无新增业务开关 | — | 本卡未引入会改变契约方向的 feature flag；回滚通过移除路由挂载与入口代码完成 |
