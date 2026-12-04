# EAAGP-001 ADR 与跨域契约草案

- 文档状态：Draft，供评审
- 所有 ADR 状态：**proposed**
- 所有正式 ADR 编号：**待 Manager 分配**
- 基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 上游：[架构设计包](architecture-design-package.md)、[差距分析](gap-analysis.md)
- 约束：本文不是共享 ADR 的批准或替换，不修改现有 ADR；跨域接口在双方正式批准前均不可声称已联调或已验收。

## 1. 草案清单与决策依赖

| 临时标识 | 正式编号 | 状态 | 主题 | 必须参与的评审方 |
| --- | --- | --- | --- | --- |
| D-AST-01 | 待 Manager 分配 | proposed | 资产身份、不可变版本、生命周期与幂等 | Architect、EAAGP-002、DBA／QA |
| D-AST-02 | 待 Manager 分配 | proposed | 资产 PEP、显式共享与审计 | Architect、EAAGP-003、Security、Human |
| D-AST-03 | 待 Manager 分配 | proposed | Schema／本体版本化验证与证据 | Architect、本体／Schema 负责人、QA |
| D-AST-04 | 待 Manager 分配 | proposed | Variant、rebase 与确定性物化 | Architect、EAAGP-002、QA |
| D-AST-05 | 待 Manager 分配 | proposed | 依赖关系、授权图与只读影响分析 | EAAGP-002／003、Architect、QA |
| D-AST-06 | 待 Manager 分配 | proposed | Tool／Connector 来源、发现与重评 | Runtime／DSH、Security、Human |
| D-AST-07 | 待 Manager 分配 | proposed | TaskRun Candidate 与普通资产发布链交接 | Runtime、Security、QA、Human |

批准顺序建议 D-AST-02 与 D-AST-01 先行，其余根据[实施切片](implementation-slices.md)串行落地。任何“批准”动作由有权角色完成，本设计 Agent 不自行接受。

---

## 2. D-AST-01：资产身份、不可变版本、生命周期与幂等

**状态：proposed；正式编号：待 Manager 分配**

### Context

现有 Draft revision、冻结行锁和规范化 digest 可复用，但不可变主要依赖服务约定，评估状态与版本内容混合，Definition 与 Version deprecated 不分离，通用幂等缺请求摘要和多维作用域。

### Decision（待批准）

1. AssetDefinition 是身份与目录元数据单元，AssetVersion 是消费单元，AssetVersionContent 是冻结不可变内容单元。
2. canonicalKind 使用统一小写 enum；入站做显式规范化或拒绝，禁止各模块自行大小写转换。
3. frozen content 由数据库触发器禁止 UPDATE／DELETE；已被引用版本 RESTRICT 删除。
4. Evaluation 是追加式证据，内容、runtimeBinding、风险或专业兼容输入变化使旧评估失效，但不修改 frozen content。
5. Definition 与 Version 生命周期分离；Version deprecated 只阻止新生产引用，历史引用默认保留，已部署实例政策另由 Human 决定。
6. 幂等唯一键严格为六段 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`；actorKind 取服务端 Principal 的 kind（human／node／service／runtime），使同 subjectId 不同 actor_kind 落在不同幂等空间。requestHash 独立计算、不参与唯一键，规范化输入为 `{method, routeTemplate, pathParameters, query?, body}`；routeTemplate 取自服务端路由表、不含真实 ID。同键同载荷返回首结果（含 IN_PROGRESS 状态返回首次进行中），同键不同载荷 409；旧四／五段键记录隔离，不回写、不迁移。
7. 冻结另有 freezeInputDigest；物化使用独立 materializationKey，不能混用通用幂等记录替代业务唯一性。

### Canonical kind 初稿

`skill、prompt、tool、schema、ontology、context`，以及现有系统已批准的其他 enum 值经映射表纳入；`Schema` 仅作为兼容输入映射为 `schema`，持久化和响应只出 canonical 值。业务规则与稳定上下文的最终 enum 待 Architect 对齐，不在本文擅自新增生产类型。

### 版本消费最小结构

```json
{
  "versionId": "aver_...",
  "assetId": "asset_...",
  "canonicalKind": "schema",
  "ownerTenantId": "tenant_a",
  "version": "1.4.0",
  "contentDigest": "sha256:...",
  "lifecycleStatus": "active",
  "evaluationEvidence": [
    {"evaluationId": "eval_...", "status": "passed", "evidenceDigest": "sha256:..."}
  ]
}
```

### Consequences

- 正面：历史可复现、评估可重放、消费者契约稳定。
- 成本：需要 expand／backfill、双读和历史异常处置；已冻结秘密不能直接擦除，需要作废与替换流程。
- 回滚：代码可回滚，已创建 frozen content／引用／审计不可删除；破坏性收缩仅 roll-forward。

### Open questions

- 版本号的生成规则与是否允许外部指定。
- 历史 digest 异常版本如何隔离，谁可批准重新评估。
- 已部署实例在 deprecated 后是继续、告警还是强制迁移。

---

## 3. D-AST-02：资产 PEP、显式共享与审计

**状态：proposed；正式编号：待 Manager 分配**

### Context

资产模块当前没有实际统一 PEP；独立 `/authz/check` 不自动保护路由。图、Variant、组包、Studio 原文和导出需要同一决策语义，跨租户不能靠局部同租户判断或目录可见性。

### Decision（待批准）

1. EAAGP-003 提供 PDP／PEP adapter；EAAGP-001 在真实读写位置调用并写审计。
2. 身份一律来自服务端认证上下文构建的 Principal；机读 Principal 为 EAAGP-003 `$defs.principal` 的 12 必填字段（`schemaVersion、kind、subjectId、tenantIds、selectedTenantId、roles、attributes、statusVersion、membershipVersion、roleVersion、authn、runtimeBinding`）。文档中的 5 字段（`kind／subjectId／tenantIds／selectedTenantId／schemaVersion`）只是展示/摘要投影，不是请求对象。请求体自报的 actor／tenant 仅作为提示，永不作为授权依据；资源归属租户 ownerTenantId 由服务端按版本解析，与 selectedTenantId 不得混用。
3. 默认拒绝。跨租户共享仅授予 read 类可见性（H-SEC-02 已批准）；消费必须经 Variant／materialize 形成本租户自有版本后消费自有版本。
4. `ast.version.read`、`ast.content.read`、`ast.version.export`、`ast.version.consume`、`ast.draft.update`、`ast.version.freeze`、`ast.version.deprecate`、`ast.share.create`、`ast.variant.materialize` 分权；read 不隐含 consume，共享不隐含编辑或敏感原文权限。
5. PDP 不可用时写操作 fail-closed（503 AUTHORIZATION_UNAVAILABLE）；读操作不得使用可能扩大权限的旧全量缓存。
6. 授权结果统一为 EAAGP-003 `$defs.decision` 的 12 必填字段（`schemaVersion、effect、reasonCode、decisionId、policyVersion、policyDigest、evaluatedAt、resourceDigest、requestHash、cacheKey、cacheExpiresAt、obligations`）；PERMIT／DENY 均带 requestId 并审计；日志不含秘密和敏感原文。001 的 `aclDecisions`／`consumeDecisions` 只是该 Decision 的 5 字段摘要投影（`effect／decisionId／reasonCode／policyVersion／policyDigest`），不构成第二套 Decision 权威。

### EAAGP-003 决策请求契约（proposed）

```json
{
  "requestId": "req_...",
  "principal": {
    "schemaVersion": "principal-v1",
    "kind": "human",
    "subjectId": "user_...",
    "tenantIds": ["tenant_b"],
    "selectedTenantId": "tenant_b",
    "roles": ["role_asset_consumer"],
    "attributes": {"department": "pilot"},
    "statusVersion": 1,
    "membershipVersion": 1,
    "roleVersion": 1,
    "authn": {
      "method": "sso",
      "strength": "STRONG",
      "credentialId": "cred_...",
      "authenticatedAt": "2026-11-06T09:55:00Z"
    },
    "runtimeBinding": null
  },
  "action": "ast.version.consume",
  "resource": {
    "type": "asset_version",
    "id": "aver_...",
    "ownerTenantId": "tenant_a",
    "canonicalKind": "tool",
    "contentDigest": "sha256:...",
    "sensitivity": "confidential"
  },
  "context": {
    "shareGrantId": "share_...",
    "purpose": "role_package_create"
  }
}
```

> `principal` 由服务端认证上下文构建，字段集必须与 EAAGP-003 `$defs.principal` 的 12 必填字段一致；`selectedTenantId` 是当前操作租户，资源 `ownerTenantId` 由服务端按版本解析，二者独立且不混用；请求体不得携带权威身份。`action` 使用 SEC 注册表 canonical 名称（`<domain>.<noun>.<verb>`，全小写）。

### EAAGP-003 决策响应契约（proposed）

```json
{
  "schemaVersion": "decision-v1",
  "effect": "PERMIT",
  "decisionId": "dec_...",
  "policyVersion": "pol_...",
  "policyDigest": "sha256:...",
  "reasonCode": "EXPLICIT_SHARE_GRANT_READ",
  "evaluatedAt": "2026-11-06T09:59:59Z",
  "resourceDigest": "sha256:...",
  "requestHash": "sha256:...",
  "cacheKey": null,
  "cacheExpiresAt": null,
  "obligations": {
    "approvalRequired": false,
    "onlineRequired": true,
    "leaseRequired": false,
    "mfaRequired": false,
    "auditProfile": "metadata",
    "redactionProfile": "none"
  }
}
```

- 列表下推所需的过滤范围不属于本 Decision 必填字段；若 EAAGP-003 后续以 `decision-v2` 可选字段或独立 query 契约提供，001 才消费。未提供时，资产服务需批量决策并做容量验证，不能在内存全量读取后无边界暴露。
- 响应只表示指定 action；不得缓存为全动作许可。撤权下一请求生效，decision 缓存不得超过批准的最短授权有效期。

### ShareGrant 操作契约（proposed）

| 字段 | 规则 |
| --- | --- |
| versionId／ownerTenantId | 必须匹配；仅所有者且具备 share 的主体可创建 |
| granteeTenantId／SubjectId | 至少一种，禁止匿名和通配符，除非另有 Human 决策 |
| actions | 仅 Human 批准的 read 类（ast.version.read／ast.content.read）；禁止 consume／export／write／execute（H-SEC-02 已批准）；授予者必须本身拥有该动作 |
| expiresAt | 必填，最长 90 天（Human 已批准），到期自动失效，可显式续期；不接受永久隐式共享 |
| revokedAt／revokedBy／reason | 逻辑撤销，追加审计，下一请求生效 |
| reShare | 始终禁止，不作为可开放字段 |

### 审计事件契约（proposed）

以 EAAGP-003 `$defs.auditEvent` 为唯一机读形状（26 必填字段）。001 不再另造 `eventType／principalKind／objectType／effect／metadataDigest` 形状：

```json
{
  "eventId": "event_...",
  "schemaVersion": "audit-event-v1",
  "chainId": "tenant_b:2026-11-06:a",
  "sequence": 1,
  "tenantId": "tenant_b",
  "occurredAt": "2026-11-06T10:00:00Z",
  "actorType": "service",
  "actorId": "rbr-rolesvc",
  "action": "ast.version.consume",
  "resourceType": "asset_version",
  "resourceId": "aver_...",
  "outcome": "DENY",
  "safeReasonCode": "CROSS_TENANT_CONSUME_NOT_SHAREABLE",
  "requestId": "req_...",
  "traceId": "trace_...",
  "decisionId": "dec_...",
  "policyVersion": "pol_...",
  "policyDigest": "sha256:...",
  "payloadHash": "sha256:...",
  "executionId": null,
  "classification": "internal",
  "prevEventHash": "sha256:...",
  "eventHash": "sha256:...",
  "checkpointId": null,
  "correctsEventId": null
}
```

> `eventType` 不是 003 AuditEvent 字段；决策审计由 `action`＋`outcome`＋`decisionId` 表达。`idempotencyKeyScopeHash` 只是 001 本地幂等/查询索引，不属于共享 AuditEvent；不得写入 003 事件对象。`payloadHash` 对应 003 的 canonical payload 摘要，替代旧的 `metadataDigest`。

### Consequences／Open questions

- 需要 EAAGP-003 明确 scope、批量决策和延迟目标；每跳授权可能影响图性能。
- 共享动作组合、最长期限、敏感原文与已部署实例撤权已由 H-SEC-02（Human／2026-11-09）批准；紧急撤销流程仍需演练确认。
- 若跨域适配器未就绪，只能交付同租户安全闭环，不能通过临时请求体 principal 冒充完成。

---

## 4. D-AST-03：Schema／本体版本化验证与证据

**状态：proposed；正式编号：待 Manager 分配**

### Context

通用 JSON Schema 子集和 flatten diff 不能支持方向性兼容、精确 import 和字段本体绑定；独立 ontology validator 未接入治理链。Studio 对象和 UPSERT 评审也不能完整表达稳定 URI、版本替代与追加证据。

### Decision（待批准）

1. 所有专业验证器有 validatorVersion；结果不可变并绑定输入 digest。
2. Schema 兼容请求必须包含 candidateVersionId、usageDirection、mode；结果为结构化 pathDiff 和 machine-readable compatibility。
3. import 只能解析到注册资产精确版本和 digest；默认不发起任意外部 URI 网络请求。
4. Schema 字段绑定为 sourcePath＋exact termVersionId；新术语版本不静默改旧绑定。
5. Ontology stableUri 与版本 URI 分离；deprecated 使用 replacedByTermVersionId，替代不得成环。
6. mapping 只有 approved 才能生产 hard 引用；自动候选只形成建议或弱关系。
7. 验证失败与“验证运行失败”分离：incompatible 是成功运行的结论，validator／import 错误另带 errorCode。

### Schema 验证请求（proposed）

```json
{
  "subjectVersionId": "aver_schema_old",
  "candidateVersionId": "aver_schema_new",
  "usageDirection": "consumer_reads_producer",
  "mode": "backward",
  "requestedBy": "user_...",
  "requestId": "req_..."
}
```

### Schema 验证结果（proposed）

```json
{
  "validationId": "sval_...",
  "result": "incompatible",
  "validatorVersion": "jsonschema-validator-v1",
  "subjectDigest": "sha256:...",
  "candidateDigest": "sha256:...",
  "importClosureDigest": "sha256:...",
  "usageDirection": "consumer_reads_producer",
  "mode": "backward",
  "pathDiff": [
    {
      "path": "$.properties.order.properties.id",
      "changeType": "required_added",
      "compatibility": "incompatible",
      "reasonCode": "CONSUMER_INPUT_REQUIRED_ADDED"
    }
  ],
  "cycles": [],
  "partial": false,
  "truncated": false
}
```

### 字段绑定（proposed）

```json
{
  "schemaVersionId": "aver_schema_new",
  "sourcePath": "$.properties.order.properties.id",
  "termVersionId": "termv_order_id_2",
  "bindingStatus": "approved",
  "bindingDigest": "sha256:..."
}
```

### 本体映射评审事件（proposed）

```json
{
  "mappingId": "map_...",
  "mappingRevision": 4,
  "inputDigest": "sha256:...",
  "decision": "approved",
  "reviewerId": "user_...",
  "reasonCode": "SEMANTICS_VERIFIED",
  "requestId": "req_..."
}
```

### Compatibility／Consequences

- 旧通用 schema 字段继续作为来源之一，但专业结论只来自 versioned validation。
- 历史证据不可覆盖；validator 升级生成新 validationId。
- 初版支持方言、JSON Schema 关键字子集、最大 import 数和本体关系约束需 Architect 批准。
- 跨租户 import／term binding 需要有效共享；无权目标用安全错误，不返回目标内容。

---

## 5. D-AST-04：Variant、rebase 与确定性物化

**状态：proposed；正式编号：待 Manager 分配**

### Context

现有 Variant 固定 parentVersionId 并有白名单物化，但 same-asset、kind、rebase、revision 和物化幂等不完整。

### Decision（待批准）

1. Variant 与 parent 必须属于同一 AssetDefinition；kind 仅允许 Skill、Prompt 和经批准的业务规则／稳定上下文。
2. 共享 parent 只授予批准的派生／读取动作，不授予修改原资产或再共享。
3. overlay 与 mergeRules 规范化、版本化；安全字段、权限、secretRef、runtimeBinding 等禁覆盖清单由专业契约定义。
4. 编辑和 rebase 使用 revision；rebase 产生新 VariantRevision，冲突按 path 三方表达。
5. 物化键包含 tenantId、parentDigest、variantRevision、canonicalOverlay、mergeRules、materializerVersion；同输入返回同 outputVersionId。
6. 物化生成 derived 依赖，保留 parent 和 Variant 来源，不自动 rebase 或升级消费者。

### Materialization 请求／响应（proposed）

```json
{
  "variantId": "var_...",
  "variantRevision": 8,
  "materializerVersion": "materializer-v1",
  "idempotencyKey": "idem_..."
}
```

```json
{
  "materializationId": "mat_...",
  "materializationKey": "sha256:...",
  "outputVersionId": "aver_...",
  "outputContentDigest": "sha256:...",
  "reusedExistingResult": true
}
```

### Consequences／Open questions

- 嵌套合并和冲突解决增加 UI／测试复杂度，但避免顶层浅合并歧义。
- 历史跨 asset Variant 不自动修正，只隔离并生成报告。
- Human／Architect 需批准 kind、字段白名单、mergeRules 和 materializerVersion 兼容策略。

---

## 6. D-AST-05：依赖关系、授权图与只读影响分析

**状态：proposed；正式编号：待 Manager 分配**

### Context

现有精确版本边、通用循环检查和反向查询是基础，但图可能读取其他租户数据，缺关系语义、持久化摘要、兼容证据和完整降级标记。

### Decision（待批准）

1. relationType 至少分 hard／weak／derived；循环、传递闭包和生产准入分别按矩阵处理。
2. 图与影响分析先授权再返回，每一跳和 RolePackage／Artifact／Release／Assignment 末端均过滤。
3. 影响分析只读，保存 root、requester、snapshotAt、dependencySnapshotDigest、algorithmVersion 和结果项。
4. 结果区分 direct／indirect／runtime，并关联 validationId／evaluation evidence 与 suggestedAction。
5. 达到深度、节点、边或时间预算时显式 partial／truncated；不自动升级、rebase 或发布。

### EAAGP-002 引用回查契约（proposed）

请求：

```json
{
  "rootVersionId": "aver_...",
  "snapshotAt": "2026-11-06T08:00:00Z",
  "requester": {
    "principal": {
      "schemaVersion": "principal-v1",
      "kind": "human",
      "subjectId": "user_...",
      "tenantIds": ["tenant_a"],
      "selectedTenantId": "tenant_a",
      "roles": ["role_asset_owner"],
      "attributes": {},
      "statusVersion": 1,
      "membershipVersion": 1,
      "roleVersion": 1,
      "authn": {
        "method": "sso",
        "strength": "STRONG",
        "credentialId": "cred_...",
        "authenticatedAt": "2026-11-06T07:55:00Z"
      },
      "runtimeBinding": null
    }
  },
  "requestId": "req_..."
}
```

响应项：

```json
{
  "references": [
    {
      "affectedType": "assignment",
      "affectedId": "assign_...",
      "directness": "runtime",
      "path": [
        {"type": "role_package", "id": "rp_..."},
        {"type": "artifact", "id": "art_..."},
        {"type": "release", "id": "rel_..."},
        {"type": "assignment", "id": "assign_..."}
      ],
      "pinnedVersionId": "aver_...",
      "pinnedContentDigest": "sha256:..."
    }
  ],
  "partial": false,
  "truncated": false,
  "snapshotDigest": "sha256:..."
}
```

对端只返回调用者有权看到的引用；分析服务还需验证返回范围并保存授权 decision 证据。若某域结果不可得，整体必须 partial，不得标为完整无影响。

### 建议动作枚举（proposed）

`none、review、suggestReevaluate、suggestRebind、suggestUpgrade、suggestRebase、blockNewConsumption`。建议不直接执行，suggestedAction 不等同审批决定。

### Open questions

- 无权末端是否允许返回聚合计数；默认建议不返回可推断计数。
- 弱关系是否允许环及其闭包深度。
- 历史分析的保留期限与再次读取权限。

---

## 7. D-AST-06：Tool／Connector 来源、发现与重评

**状态：proposed；正式编号：待 Manager 分配**

### Decision（待批准）

1. Tool runtimeBinding 和输入输出 Schema 固定到版本；构建、评估和真实消费使用同一 digest。
2. Connector 只保存 secretRef，不保存秘密原文；数据范围、endpointRef 和敏感原文分别授权。
3. 健康分配置、连通、认证、能力和真实调用，快照带 environmentClass。
4. 发现只生成 ChangeProposal；人工采纳创建新 Draft，不直接覆盖 frozen 资产。
5. 不兼容 Schema、runtimeBinding 变化或风险提升使旧评估失效，按风险策略重评／审批。
6. 固定夹具必须标 `externalSystemCalled=false`、`modelInvoked=false` 等实际事实，不得升级为 E2。

### 评估失效事件（proposed）

```json
{
  "versionId": "aver_tool_...",
  "reasonCode": "RISK_LEVEL_INCREASED",
  "previousEvaluationId": "eval_...",
  "inputDigest": "sha256:...",
  "requiredAction": "reevaluate_and_approve",
  "requestId": "req_..."
}
```

### Open questions

- 高风险 Tool 的审批角色和真实外部写操作范围。
- Connector 发现支持的能力集合、超时与数据范围。
- 秘密泄露后的凭证作废和历史版本处置。

---

## 8. D-AST-07：TaskRun Candidate 与普通资产发布链交接

**状态：proposed；正式编号：待 Manager 分配**

### Decision（待批准）

1. Candidate 是独立对象，保留 sourceTaskRunId、sourceDigest、tenant 和 candidateKind；旧 flywheel 晋升不自动视为合规 Candidate。
2. 脱敏、通用化、人工评审和回归都有追加证据及版本；所有评审绑定 candidateRevision。
3. 来源无权限、撤权或 digest 变化时拒绝或 Blocked；模拟证据不能替代真实必需门禁。
4. Handoff 只创建普通 AssetDraft，仍走冻结、评估、授权和 EAAGP-002 消费门禁。
5. 来源幂等键包含 tenant、sourceTaskRunId、sourceDigest、candidateKind；重复 Handoff 返回同一 assetDraftId。

### Handoff 前置响应（proposed）

```json
{
  "candidateId": "cand_...",
  "candidateRevision": 6,
  "gates": {
    "sourceAuthorized": true,
    "sanitized": true,
    "generalized": true,
    "reviewApproved": true,
    "regressionPassed": true
  },
  "handoffDigest": "sha256:..."
}
```

成功响应仅含 `candidateId、assetDraftId、handoffDigest、requestId`，不含 `productionReleased=true`。

### Open questions

- TaskRun 保留、来源删除和证据可见期限。
- 脱敏规则、回归集、人工评审角色和必需 E2 等级。
- 旧 `/flywheel/promote` 的禁用时间和兼容调用方迁移。

---

## 9. 跨域版本与兼容规则

1. 契约使用显式 `contractVersion` 或现有 v1 媒体／路径版本；新增可选字段可向后兼容，改变含义、必填性或权限语义必须升级并协调双方。
2. 每次联调保存双方 build、contractVersion、requestId 和测试证据；不得只以对端 mock 通过声称跨域完成。
3. 错误码按统一 `{error:{code,message,requestId,details}}`；跨域保留原 requestId 并增加安全 causeCode。
4. 权限、digest、状态和环境等级字段为安全语义，不得由旧消费者省略后继续生产消费。
5. EAAGP-001 不直接修改 EAAGP-002／003 文件；双方各自 Task Order 负责实现，Manager 串行集成共享入口。

## 10. 待 Human 批准的政策汇总

| 政策 | 已批准／推荐默认 | 未批准时行为 |
| --- | --- | --- |
| 跨租户共享（H-SEC-02，Human 已批准 2026-11-09） | 仅只读元数据／正文（read 类）、版本级、显式、最长 90 天、可撤销、不可再共享；禁止 export／consume／write／execute | 关闭跨租户共享 |
| deprecated | 只阻止新生产引用，历史保留 | 不开启自动强制迁移 |
| 敏感原文／导出（H-SEC-02，已批准） | 敏感原文不共享、raw 走独立导出审批、目录可见不继承 | 默认拒绝 |
| 秘密入 frozen 版本 | 撤权、阻止新消费、作废凭证、新建安全版本 | 不改写历史、不删除审计 |
| 高风险 Tool | 风险提升需重评和人工审批 | 阻止新生产消费 |
| Candidate | 全部证据通过仅交接 Draft | 未通过不得 Handoff |
| 本体 URI／Variant 字段 | 明确所有权和白名单 | 仅本地草稿，不生产引用 |
| 审计／证据保留 | 不物理删除关键历史，期限另定 | 不执行清理 |

## 11. 评审签核位（均未签核）

| 草案 | Architect | EAAGP-002 | EAAGP-003 | Security／Human | 结果 |
| --- | --- | --- | --- | --- | --- |
| D-AST-01 | 待评审 | 待评审 | 不适用／知会 | 待政策确认 | proposed |
| D-AST-02 | 待评审 | 待评审 | 待评审 | 待政策确认 | proposed |
| D-AST-03 | 待评审 | 知会 | 权限复用 | 待政策确认 | proposed |
| D-AST-04 | 待评审 | 待评审 | 权限复用 | 待政策确认 | proposed |
| D-AST-05 | 待评审 | 待评审 | 待评审 | 待政策确认 | proposed |
| D-AST-06 | 待评审 | 待评审 | 权限复用 | 待政策确认 | proposed |
| D-AST-07 | 待评审 | 后续消费知会 | 权限复用 | 待政策确认 | proposed |

本表只是评审追踪模板，不构成任何签核。

---

## 12. P2-1 跨域权威与投影映射（2026-11-16 追加，QA02-F03）

**状态：proposed。** 本节只补齐 001↔003 的机读权威和投影声明，不改变上述任何 ADR 的 proposed 状态，不构成实现或验收结论。

### 12.1 权威声明

1. **EAAGP-003 是 `AuditEvent`／`Principal`／`Decision` 的唯一机读权威。** 001 不拥有并行审批、授权 Decision 或审计链事实；001 只产生经 003 校验的调用和投影。
2. 001 `data-contracts.schema.json` 的 `$defs.principal`、`$defs.decision`、`$defs.assetAuditEvent` 与 003 同名定义逐字段一致（12／12／26 必填字段），作为 001 侧自校验的镜像；任何字段增删必须先改 003，再同步 001，禁止 001 单方面扩展。
3. `role-closure-contract.json` 的 `principalSchema`（5 字段）和 `aclDecisions`／`consumeDecisions`（5 字段决策摘要，另带 `versionId`／`action` 等资源上下文）保留为**展示/审计摘要投影**，不是发给 003 的 Principal/Decision 请求对象，也不作为授权依据。实际跨域 PDP 请求必须是 12 字段 Principal；实际 Decision 由 003 返回 12 字段对象，001 只保存 `decisionId` 和摘要投影。
4. 001 `architecture-design-package.md` §9.2 的字段清单是**逻辑最小字段说明**；机读形状以本节和 `data-contracts.schema.json` 为准。其中 `idempotencyKeyScopeHash` 是 001 本地幂等/查询索引，不属于共享 `AuditEvent`；`metadataDigest` 由 003 `auditEvent.payloadHash` 取代；`id`／`eventId` 统一为 `eventId`。

### 12.2 Principal 投影映射（003 `$defs.principal` → 001）

| 003 必填字段 | 001 机读字段 | 5 字段摘要投影 | 说明 |
|---|---|---|---|
| schemaVersion | schemaVersion | ✓ | `principal-v1`／`principal-v2` |
| kind | kind | ✓ | 权威枚举；001 不另存 `principalKind` |
| subjectId | subjectId | ✓ | 稳定主体 ID |
| tenantIds | tenantIds | ✓ | 权威成员集合 |
| selectedTenantId | selectedTenantId | ✓ | 当前操作租户；与资源 `ownerTenantId` 独立 |
| roles | roles | — | 角色投影，可空 |
| attributes | attributes | — | 环境/部门/clearance 等权威属性投影 |
| statusVersion | statusVersion | — | 缓存失效版本 |
| membershipVersion | membershipVersion | — | 缓存失效版本 |
| roleVersion | roleVersion | — | 缓存失效版本 |
| authn | authn | — | method／strength／credentialId／authenticatedAt |
| runtimeBinding | runtimeBinding | — | 仅 runtime 必填；其余 kind 为 null |

> 5 字段摘要只用于闭包输入展示、审计摘要和 UI；不得把它序列化为 003 `principal` 请求。若调用方只有摘要，003 必须从认证上下文重建完整 Principal，而不是补默认值。

### 12.3 Decision 投影映射（003 `$defs.decision` → 001）

| 003 必填字段 | 001 机读字段 | 5 字段摘要投影 | 说明 |
|---|---|---|---|
| schemaVersion | schemaVersion | — | `decision-v1`／`decision-v2` |
| effect | effect | ✓ | PERMIT／DENY；旧 `allow` 不进入新契约 |
| reasonCode | reasonCode | ✓ | 拒绝/允许原因 |
| decisionId | decisionId | ✓ | 与审计 `decisionId` 同一不可变 ID |
| policyVersion | policyVersion | ✓ | 策略版本 |
| policyDigest | policyDigest | ✓ | 策略摘要 |
| evaluatedAt | evaluatedAt | — | 求值时间 |
| resourceDigest | resourceDigest | — | 资源版本摘要 |
| requestHash | requestHash | — | 请求 canonical 摘要 |
| cacheKey | cacheKey | — | 可空 |
| cacheExpiresAt | cacheExpiresAt | — | 可空 |
| obligations | obligations | — | approval／online／lease／mfa／audit／redaction |

> `aclDecisions[i]`／`consumeDecisions[i]` 的 5 字段是摘要投影，不能反序列化为 003 `decision`。完整 Decision 只在 003 求值边界产生；001 保存 `decisionId` 关联审计，不复制 obligations 作为第二权威。

### 12.4 AuditEvent 投影映射（003 `$defs.auditEvent` → 001）

001 的机读审计对象使用与 003 相同的 26 个字段，不再保留 `eventType`、`principalKind`、`objectType`、`effect`、`metadataDigest` 形状。历史 AST 本地字段按下表一次性映射；新写入不得再生成本地形状：

| 001 历史字段 | 003 `auditEvent` 字段 | 规则 |
|---|---|---|
| id | eventId | 重命名；不得同时保留两字段 |
| principalKind | actorType | 枚举与 003 一致；`human/node/service/runtime/org-position/dsh-resource` |
| principalSubjectId | actorId | 重命名 |
| selectedTenantId | tenantId | 事件所属租户 |
| objectType | resourceType | 重命名 |
| objectId | resourceId | 重命名 |
| effect | outcome | PERMIT／DENY 映射到同名枚举；其他 outcome 只由 003 定义 |
| metadataDigest | payloadHash | 摘要语义由 003 定义 |
| decisionId／policyVersion／policyDigest／requestId | decisionId／policyVersion／policyDigest／requestId | 同名；`requestId` 保留原值 |
| revision | — | 不是 AuditEvent 字段；如需版本证据放本地查询投影或 payload 摘要 |
| createdAt | occurredAt | 重命名 |
| principalTenantIdsDigest | — | 不进入共享 AuditEvent；由 003 链/主体快照按需查询 |
| versionId／contentDigest | — | 不进入共享 AuditEvent；由 `resourceId`＋`payloadHash` 和资源查询关联 |
| idempotencyKeyScopeHash | — | 001 本地幂等/查询索引，不属于共享 AuditEvent |

> `chainId`、`sequence`、`prevEventHash`、`eventHash`、`checkpointId`、`correctsEventId` 由 003 审计链生成和校验；001 只提交事件事实，不自行计算链哈希。`traceId`、`executionId`、`classification` 由调用上下文提供；缺失时按 003 fail-closed 规则拒绝，不填默认值。

### 12.5 关闭条件与验证

- 001 `data-contracts.schema.json` 正例、必填反例和未知字段反例仍由 DESIGN-E0 执行；本追加后 001 `4/4 · 14/14` PASS。
- 001 与 003 的字段集比对以 003 `$defs.principal`／`$defs.decision`／`$defs.auditEvent` 为准；本表是人工映射声明，不是跨域联调证据。
- 仍然 **NOT RUN**：真实 003 PDP、跨服务认证、PostgreSQL／Migration、浏览器、E1～E3。任何人不得据本节声称已联调或已验收。

## REBASE-001-003 注记（2026-12-04）

> 只追加。上文契约句子保留。

新写入的版本 id 为 `${assetId}@${version}`。`version` 为 TEXT，新写入应当是 semver。API 生命周期枚举为 `ACTIVE`/`DEPRECATED`，`asset_definition.status` 保持小写映射。Principal 与 Decision 的请求对象以 003 的 12 字段为准；本包 5 字段摘要是投影。一期不可变只承诺 API 层 L1。详见 `implementation-slices.md` §15。本节不批准实施。
