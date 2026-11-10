# 数字资产中心数据结构与可机读契约

- 状态：`OPTIMIZED`；不是已执行的 PostgreSQL Migration。
- 机读 Schema：[data-contracts.schema.json](./data-contracts.schema.json)（JSON Schema 2020-12）。
- 正例数据：[data-examples.json](./data-examples.json)。
- 本文件选择评审所需核心对象；完整逻辑字段仍以[架构设计包](./architecture-design-package.md)为准。
- 优化变更：见 [design-optimization-report.md](design-optimization-report.md)。

## 1. 权威对象与关系

| 对象 | 权威来源 | 必需身份字段 | 核心约束 |
|---|---|---|---|
| AssetDefinition | Asset Service | id、tenantId、canonicalKind、slug、revision | `(tenantId, canonicalKind, slug)` 唯一 |
| AssetDraft | Asset Service | id、assetId、baseVersionId、workingContent、revision | 乐观锁；一个资产最多一个活跃 Draft |
| AssetVersion | 冻结事务 | versionId、assetId、tenantId、version、contentDigest | 内容不可 UPDATE/DELETE；版本废弃不改写内容 |
| AssetVersionContent | 冻结事务 | versionId、canonicalContent、contentDigest、frozenAt | UPDATE/DELETE 触发器拒绝；digest 与内容对应 |
| ShareGrant | 所有者租户授权事务 | id、versionId、ownerTenantId、granteeTenantId、actions、expiresAt | 精确版本；仅 read 类动作（H-SEC-02 已批准）；consume/export/write 禁止入 Grant；最长 90 天；不可再共享 |
| AssetDependency | 冻结事务 | id、sourceVersionId、targetVersionId、relationType | 精确版本外键；删除 RESTRICT；环策略按类型 |
| DependencyClosure | 组包前置检查 | ownerVersionId、closureSnapshotId、closureSchemaVersion、resolvedAt、dependencyDigest、closureDigest、nodes、edges、knowledgeSnapshots、compatibilityResults、aclDecisions、algorithmVersion | 权威闭包快照（closure-v1）；不信任客户端；失效规则见 role-closure-contract.json |
| Variant | Variant Service | id、assetId、parentVersionId、revision、parentDigest、overlay | same-asset；物化键唯一；禁改秘密/权限/runtimeBinding |
| Materialization | 物化事务 | id、materializationKey、outputVersionId、parentDigest、variantRevision | 唯一键保证同输入同输出 |
| Candidate | TaskRun 来源快照 | id、sourceTaskRunId、sourceDigest、revision、gates | 全部门禁通过只创建 AssetDraft |
| ImpactAnalysis | 只读分析快照 | analysisId、rootVersionId、snapshotAt、partial、truncated | partial/truncated 时 safeToProceed=false |
| SchemaValidation | 验证事务 | validationId、subjectVersionId、candidateVersionId、usageDirection、mode | 绑定 validatorVersion 和 importClosureDigest |
| AssetAuditEvent | 审计事务 | id、principalKind、principalSubjectId、selectedTenantId、action、objectType、objectId、effect、decisionId、requestId | 追加式；PERMIT／DENY 均记录；只信服务端 Principal，不记录请求体自报身份 |

## 2. 字段级审查顺序

1. 在 `data-examples.json` 核对 `assetVersion.contentDigest`、租户和冻结内容，确认版本与定义不是同一权威对象。
2. 核对 `shareGrant.actions`：示例只给 read 类 `ast.version.read`／`ast.content.read`；consume／export／write 不得出现在 Grant 中（H-SEC-02 已批准）。
3. 核对 `variant.parentDigest` 与 `materializerVersion`：二者任一变化都不得复用旧物化结果。
4. 核对 `candidate.gates` 五项全部为 true；Handoff 的返回类型仍只是 Draft。
5. 核对 `impactAnalysis.safeToProceed` 与 partial/truncated 一致，不能由 UI 自行推断安全。
6. 核对 `dependencyClosure.dependencyDigest` 与 nodes/edges/knowledgeSnapshots/compatibilityResults/aclDecisions/algorithmVersion 全部输入一致，`closureSnapshotId` 由摘要派生；组包时按 `role-closure-contract.json` 重新计算而非信任客户端自报。
7. 核对 `assetAuditEvent.action` 使用新命名格式 `<domain>.<noun>.<verb>`，不使用旧名称。

## 3. 跨对象 Digest 关系图

```text
AssetDefinition.revision ─────────────────────────────────────────┐
     │                                                            │
     ├──> AssetDraft.baseVersionId + revision                     │
     │         │                                                  │
     │         └──> freeze ──> AssetVersion.version + contentDigest
     │                              │                             │
     │                              ├──> AssetVersionContent.contentDigest (相同)
     │                              │                             │
     │                              ├──> AssetDependency.sourceVersionId
     │                              │         │                   │
     │                              │         └──> targetVersionId
     │                              │                   │         │
     │                              ├──> DependencyClosure ───────┘
     │                              │     .dependencyDigest = SHA-256(
     │                              │         nodes + edges + knowledgeSnapshots +
     │                              │         compatibilityResults + aclDecisions +
     │                              │         algorithmVersion)
     │                              │     .closureSnapshotId = "dcs_" + dependencyDigest[:16]
     │                              │     .closureDigest = SHA-256(nodes+edges)（兼容旧字段）
     │                              │
     │                              ├──> AssetVariant.parentVersionId
     │                              │     .parentDigest = AssetVersion.contentDigest
     │                              │     .baseParentDigest (rebase 前)
     │                              │           │
     │                              │           └──> Materialization
     │                              │                 .materializationKey = SHA-256(
     │                              │                   tenantId + parentDigest +
     │                              │                   variantRevision + overlay +
     │                              │                   mergeRules + materializerVersion)
     │                              │                 .outputVersionId → 新 AssetVersion
     │                              │
     │                              └──> ShareGrant.versionId
     │                                    .actions（仅 read 类；consume 不经 Grant，
     │                                    需 Variant 物化自持版本后消费）
     │
     └──> AssetAuditEvent.objectId + contentDigest + decisionId + principal 摘要 + effect
```

## 4. 数据库落地时必须保留的约束

- `asset_version_content` 的 UPDATE/DELETE 触发器；应用账号不得绕过。
- `asset_dependency(sourceVersionId, targetVersionId)` 精确版本外键，删除 RESTRICT。
- `share_grant` 的有效期、撤权和动作 CHECK；跨租户默认无授权。
- `asset_variant` same-asset 复合约束/触发器，`materialization` 唯一物化键。
- `asset_candidate` 来源幂等键、追加式 Review/Evidence；评审绑定 candidateRevision。
- `idempotency_record` 六段唯一键 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`；`request_hash` 独立存储不参与唯一键；同键异载荷 409；跨租户／actor_kind／actor 隔离；旧四／五段键记录隔离不回写。
- `dependency_closure` 的 dependencyDigest 与全部闭包输入（nodes/edges/knowledgeSnapshots/compatibilityResults/aclDecisions/algorithmVersion）一致性由服务层保证，数据库存储为只读快照；失效规则见 role-closure-contract.json。
- `asset_audit_event` 追加式写入，不允许 UPDATE/DELETE。

## 5. 不可变性与敏感级别

| 对象/字段 | 不可变 | 敏感级别 | 说明 |
|---|---|---|---|
| AssetVersionContent.canonicalContent | 是 | 中 | 冻结后触发器保护 |
| AssetVersionContent.contentDigest | 是 | 低 | 与内容绑定 |
| AssetVersion.lifecycleStatus | 否（可 deprecate） | 低 | 只能 Active → Deprecated |
| ShareGrant.actions | 否（可撤权） | 中 | 撤权追加 revokedAt，不修改原记录 |
| ShareGrant.granteeTenantId | 是 | 低 | 创建后不可变更 |
| AssetAuditEvent.* | 是 | 高 | 追加式，含 decisionId |
| ConnectorDetails.secretRef | 是 | 高 | 不存秘密原文 |
| Variant.overlay（秘密字段） | 是 | 高 | secret/runtimeBinding/permissions 禁改 |

## 6. 可执行检查

```bash
python .tasks/review/validation/run_validation.py --domain EAAGP-001
```

脚本会先校验 JSON 示例的 required/type/enum/pattern/additionalProperties，再运行核心场景。它验证的是本契约及参考规则，不连接数据库、不调用生产 API。
