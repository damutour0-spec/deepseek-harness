# EAAGP-002 岗位和发布中心架构设计包

- 状态：`proposed`，待 Developer／QA／Manager／Human 评审

- 需求：[REQ-RBR-001～008](../../../docs/requirements/REQ-RBR-role-build-release.md)

- 现状依据：[current-state-matrix.md](./current-state-matrix.md)

- 差距依据：[gap-analysis.md](./gap-analysis.md)

- 状态机详述：[release-state-machine.md](./release-state-machine.md)

- ADR／契约草案：[adr-contract-drafts.md](./adr-contract-drafts.md)

## 1. 设计范围与结论

本设计覆盖 RoleDefinition、RolePackage、PackageCompiler、BuildArtifact、EvaluationRun、ApprovalRound、ReleaseWorkflow、PackageRelease、ReleaseBatch／Target、RuntimeAssignment 接口、TaskRun 版本边界、控制台和 additive Migration。

推荐采用以下组合：

1. **不可变内容＋独立审批轮次＋新 rollback Release**。

2. ReleaseWorkflow 管理构建前至审批准备的执行过程；PackageRelease 只在最终 Artifact 和合格 EvaluationRun 存在后创建，管理审批和发布后执行。

3. Assignment 是实例×岗位的最小发布与调度权威；ReleaseTarget 只保存发布编排事实，不另造 ready 来源。

4. 完整内容 digest、评估绑定 digest、审批 payloadHash 和发布签名使用同一 canonicalization 契约，但各自职责不混淆。

5. 复用当前模块化单体、PostgreSQL、Node Agent 和对象存储抽象，不引入新 Orchestrator，不改变一个 DSH 进程一个 active Artifact 的已接受约束。

本设计不声称任何目标能力已经实现或通过验收。

## 2. 上下文与职责边界

| 组件 | 本域职责 | 不属于本域的权威职责 |

|---|---|---|

| Role Studio | 编辑 RoleDefinition、创建 RolePackage、查看闭包和 digest | 自行判定资产权限、补全传递依赖 |

| PackageCompiler | 校验兼容矩阵、规范化、映射 DSH、扫描秘密、生成 Manifest | 修改 AssetVersion，伪造业务评估 |

| Evaluation 接口 | 固定评估绑定、记录适用性和结论 | 自行生成 Dataset／Gate 权威版本 |

| Approval／Signing | 审批轮次、payloadHash、职责分离、签名和审计 | 信任客户端 approverId，管理企业身份源 |

| Release Control | 状态机、批次、暂停恢复、扩量、回滚、操作幂等 | 直接声明节点 ready，修改节点本地 Artifact |

| Fleet／Runtime 接口 | 下发 Assignment Desired、读取 Observed、展示真实回执 | 以 ReleaseTarget 替代 Assignment |

| TaskRun | 固定创建时执行版本，回滚后按边界路由 | 回滚运行中任务或自动补偿外部业务 |

| Console | 展示权威对象、冲突、失效和回执，提交危险操作确认 | 在浏览器计算权限、审批有效性或 ready |

## 3. 全局不变量

| 编号 | 不变量 | 强制位置 |

|---|---|---|

| INV-01 | RolePackage、BuildArtifact 及已审批 Release 的签名内容不可变；变化通过新对象／新 Release | Service＋DB trigger／条件更新 |

| INV-02 | 所有对象有 tenantId；跨租户读取、共享和发布默认拒绝 | Service PDP＋DB tenant key／RLS（若 SEC 采用） |

| INV-03 | RolePackage 只引用精确、不可变、已发布、未废弃且有权使用的 AssetVersion 和知识快照 | AST 契约＋冻结事务复核 |

| INV-04 | contentDigest 由完整 canonical Manifest 计算，节点和控制面算法一致 | Compiler＋Agent 契约测试 |

| INV-05 | EvaluationRun 必须绑定 artifactId、contentDigest、dataset、gate、runtime；绑定不同即不适用 | EVA＋审批查询 |

| INV-06 | ApprovalRound 与签名覆盖同一 payloadHash；范围扩大必须新 Release、新审批 | Approval Service＋DB 外键 |

| INV-07 | PackageRelease 每次写操作以 revision 条件更新；命令以 Idempotency-Key 去重 | API＋DB |

| INV-08 | 申请受理、审批通过、Assignment Desired、Observed 回执和 ready 分开持久化 | Release／Fleet／Runtime |

| INV-09 | ready 只能由服务端根据 Assignment Observed、实例健康、能力、依赖、容量和新鲜度计算 | Fleet；RBR 只读 |

| INV-10 | 一个 DSH 进程一个 active Artifact；禁止未评审的多 Artifact 并行和热切换 | Runtime／ADR 0005 |

| INV-11 | 暂停阻止新批次和新任务，不终止 RUNNING TaskRun | Release＋Fleet |

| INV-12 | 回滚创建新 rollback Release；旧 RUNNING 版本不变，旧 PENDING 默认失败关闭，新任务走 rollback Release | Release＋Fleet |

| INV-13 | 配置回滚不等于外部业务补偿；补偿需独立审批、幂等和 businessReceipt | 业务补偿契约 |

| INV-14 | 秘密只保存 secretRef，不出现在 Artifact、日志、事件或 UI | Compiler＋日志／审计检查 |

| INV-15 | 所有推进和拒绝都有结构化原因、actor、authzDecisionId 和关联对象 | Audit／Outbox |

## 4. 对象模型与对象级不变量

以下字段是逻辑契约，不是本任务已执行的 Migration。物理命名可在 ADR 评审时调整，但语义不得削弱。

### 4.1 RoleDefinition

| 字段 | 说明 |

|---|---|

| id／tenantId | 租户内稳定岗位 ID |

| revision | 从 1 单调递增，配合 If-Match |

| name／description／owner | 基础管理信息 |

| responsibility | 职责、边界和禁止事项 |

| inputSchemaRef／outputSchemaRef | 精确 Schema AssetVersion 或编辑期草稿引用，冻结时解析 |

| orchestration | 步骤、Skill／Tool 编排和失败策略；只允许受支持 DSL |

| modelPolicy | 模型选择策略、允许版本范围和参数限制，不保存密钥 |

| contextPolicy | 上下文段、Provider、预算、freshness 和知识引用 |

| runtimeRequirements | runtimeType、允许 runtimeVersion、能力和资源需求 |

| quotaPolicy | 并发、速率、token、成本等配额引用 |

| evaluationPolicy | 离线数据集、Gate、baseline 和在线门禁引用 |

| acceptancePolicy | 验收项和必需证据级别 |

| status | DRAFT／ACTIVE／ARCHIVED；ARCHIVED 不允许新生产包 |

| createdBy／updatedBy／timestamps | 服务端主体和审计事实 |

不变量：更新必须 revision 匹配；更新 RoleDefinition 不 UPDATE 任何已冻结 RolePackage；权限由 SEC 对岗位对象和租户判定。

### 4.2 RolePackage 与 DependencyClosureSnapshot

RolePackage 顶层字段以 Schema `rolePackage` 为准：id、tenantId、roleId、roleDefinitionRevision、versionLabel、frozenPayload、packageDigest、frozen、createdAt、createdBy。`frozenPayload` 的逐字段嵌套合同见 [data-structures.md](./data-structures.md) §2.2；其中保存 Definition 快照 digest、精确 AssetVersion/Knowledge/policy/runtime/evaluation/quota/acceptance 引用和 AST closure/dependency digest。

当前 AST `DependencyClosure` 权威响应只有 `ownerVersionId`、`closureDigest`、`nodes`、`edges`、`algorithmVersion`、`partial`、`truncated`。RBR 所需的 `closureSnapshotId`、`closureSchemaVersion`、`resolvedAt`、`knowledgeSnapshots`、`compatibilityResults`、`aclDecisions` 不在当前 AST schema 中。RBR freeze 在 AST 提供经接受的扩展或另一个有权威来源的关联响应前必须失败关闭；不得从 nodes/edges 推造 ID、ACL 或兼容结论。字段映射及逐项可用状态见 [data-structures.md](./data-structures.md) §2.2；示例中的 `dcs_demo_001` 是 DESIGN-E0 fixture。

不变量：同一 closureSnapshotId 的解析结果不可变；相同输入语义生成相同 packageDigest；缺依赖、浮动版本、越权、deprecated、不闭合或不兼容均返回结构化 422，不创建“部分生产包”。

### 4.3 BuildJob

| 字段 | 说明 |

|---|---|

| id／tenantId／rolePackageId／rolePackageDigest | 固定构建输入 |

| compilerVersion／runtimeVersion／compatibilityMatrixVersion | 固定工具链和兼容依据 |

| buildInputDigest | 完整规范化输入 digest |

| status | QUEUED／VALIDATING／BUILDING／SCANNING／FINALIZING／SUCCEEDED／FAILED／CANCELLED |

| attempt／parentBuildJobId | 重试和血缘，不覆盖旧尝试 |

| idempotencyKey／requestedBy | 命令去重和审计 |

| logObjectRef／logDigest | 脱敏构建日志 |

| errorCode／errorDetails | 结构化失败，不含秘密 |

| artifactId | 仅 SUCCEEDED 后指向不可变 Artifact |

不变量：只有 SUCCEEDED 可关联 Artifact；重试创建 attempt，不改变已失败记录；相同幂等键和请求体返回原 BuildJob。

### 4.4 BuildArtifact、ArtifactManifest 与 StoredArtifactObject

BuildArtifact：id、tenantId、rolePackageId／Digest、buildJobId、compilerVersion、runtimeVersion、manifestObjectRef、manifestDigest、contentDigest、sourceProvenance、buildLogRef／Digest、createdAt。

ArtifactManifest 的字段以 `data-contracts.schema.json` 的 `artifactManifest` 为准：schemaVersion、artifactId、tenantId、rolePackageId、rolePackageDigest、buildInputDigest、compilerVersion、runtimeVersion、compatibilityMatrixVersion、compatibilityMatrixDigest、dependencyDigest、normalizationRulesVersion、entrypoint、files、contentDigest。每个 `files[]` 元素严格为 path、objectDigest、size、mediaType；Schema 禁止额外字段。

BuildArtifact／构建证据索引单独保存 manifestObjectRef、manifestDigest、sourceProvenance、脱敏 buildLogRef/buildLogDigest、secretScanReportRef 和 profile/patch 逻辑引用。StoredArtifactObject 以 objectDigest 寻址，保存 objectRef、size、mediaType、存储校验和和保留策略。objectRef 和运行时 locator 不在 Manifest.files，也不进入 contentDigest；任何要成为 Artifact 内容身份的元数据必须先进入 Schema 并重算摘要。

不变量：

- `contentDigest = SHA-256(canonical(ArtifactManifest))`；Manifest 内 files 按规范路径排序。

- 每个文件下载后重算 objectDigest；Manifest 下载后重算 contentDigest。

- 对象存储、DB 或节点任一处 digest 不符都失败关闭。

- Artifact 及其 Manifest 不可 UPDATE；需要变化时创建新 artifactId。

### 4.5 EvaluationRun 与 EvaluationBinding

EvaluationRun 字段以 `data-contracts.schema.json` 为准：id、tenantId、artifactId、contentDigest、datasetVersionId、datasetVersionDigest、inputSnapshotDigest、datasetDigest、gateVersionId、gatePolicyDigest、gateDigest、runtimeVersion、baselineArtifactId、baselineDigest、evaluationBindingDigest、evaluationType、status、gateDecision、applicability、staleReasons、evidenceLevel、startedAt、completedAt。baseline 两字段可为 null。

`evaluationBindingDigest` 覆盖 Artifact/Dataset/InputSnapshot/Gate/Runtime/Baseline 的精确绑定，不覆盖执行时间和结果。运行状态为 QUEUED／RUNNING／COMPLETED／FAILED／CANCELLED；完成状态与结论分开，gateDecision 为 PASSED／FAILED／INSUFFICIENT_EVIDENCE／NOT_EVALUATED。`applicability` 是查询时计算的 CURRENT／STALE／UNRESOLVED 并带 staleReasons，不改写历史结果。指标与原始证据由 EVA 按 EvaluationRun ID 存放在证据服务，不扩展本 Schema 对象。

技术一致性检查、业务质量和安全硬门禁必须分型：

- `technical` 通过只证明结构和 digest 等技术条件；

- `quality` 结论需要 EVA 的版本化数据和真实指标；

- `security` 硬门禁需要 SEC／EVA 的明确证据；

- Release 所需类型由 evaluationPolicy 决定，缺任一必需结论不得审批。

### 4.6 ApprovalRound、ApprovalDecision 与 ReleaseSignature

ApprovalRound 是 SEC 审批事实的 RBR 业务投影，字段以 `data-contracts.schema.json` 的 `approvalRound` 为准：id、tenantId、packageReleaseId、roundNo、secApprovalRequestId、secDecisionIds、secActionExecutionId、canonicalPayload、payloadHash、nonceHash、status、expiresAt、createdAt、createdBy。不得另存 `releaseId`/`payloadJson` 作为并行权威字段；`packageReleaseId` 关联 PackageRelease，payload 内 `releaseId` 必须等于该对象 id。

RBR 投影状态为 PENDING／APPROVED／REJECTED／STALE／SUPERSEDED／EXPIRED／REVOKED／CONSUME_PENDING／CONSUMED。SEC `ApprovalRequest` 是审批、撤销和 nonce 消费的权威；`secDecisionIds` 投影 SEC `ApprovalDecision.id`，`secActionExecutionId` 投影 SEC `ActionExecution.id`；`canonicalPayload` 是送入 SEC 的同一不可变 payload，不能单独编辑。SEC 请求处于 CONSUMED 而 RBR 尚未核实唯一 receipt 时用本地投影态 CONSUME_PENDING；收到 ActionExecution 和业务 receipt 并核实 Release CAS 后再投影为 CONSUMED。`secActionExecutionId` 未核实前必须为 null。SEC request 的 `rbrRoundId` 必须反向等于本地 Round.id。

RBR 不创建审批或授权 Decision 权威实体。审批决定仅存在 SEC `ApprovalDecision` 中，字段为 schemaVersion、id、approvalId、round、approverSubjectId、decision（APPROVE／REJECT）、reason、decidedAt、authnStrength、payloadHash、policyDigest；RBR 只投影其 id 和状态。授权结果是不同的 SEC `Decision`：`decisionId` 是审计关联 ID，`effect` 为 PERMIT／DENY，另含 reasonCode、policyVersion/policyDigest、resourceDigest、requestHash 和 obligations。RBR 操作审计中的 `authzDecisionId` 映射 SEC 授权 `Decision.decisionId`，仅 `effect=PERMIT` 可继续；不得将其混作 ApprovalDecision ID，也不得将其存入 `secDecisionIds`。

SEC `ActionExecution` 的边界字段为 schemaVersion、id、approvalId、tenantId、action、nonceHash、payloadHash、requestHash、executorSubjectId、connector、businessReceiptRef/businessReceiptDigest、state、acceptedAt/startedAt/finishedAt、resultDigest、errorCode、reconciliationState；SEC 是消费和执行记录的唯一权威。ReleaseSignature 的 RBR 契约字段为 id、tenantId、packageReleaseId、approvalRoundId、payloadHash、algorithm、keyId、signatureRef、signedAt、trustStatus。

不变量：ApprovalRound.secApprovalRequestId 唯一且 tenant-scoped；SEC `ApprovalRequest.id`、`rbrRoundId` 与 Round 双向关联；payloadHash 必须等于 SEC Request、该 Request 的每条 ApprovalDecision、ActionExecution 与 ReleaseSignature 的 payloadHash。nonceHash 只能由 SEC 原子消费一次。SEC 状态使用其正式大写枚举；Round 的 CONSUME_PENDING 是本地对账投影，不写回 SEC。SEC STALE/SUPERSEDED 直接映射到同名 Round 状态。Decision 不可 UPDATE／DELETE，只能由 SEC 追加决策或新 request/round。审批通过不表示 Artifact 已下发或节点 ready。

### 4.7 ReleaseWorkflow

ReleaseWorkflow 字段以 Schema `releaseWorkflow` 为准：id、tenantId、rolePackageId、rolePackageDigest、status、buildJobId、artifactId、contentDigest、evaluationRunIds、packageReleaseId、revision、lastErrorCode。当前尝试从这些 ID 引用和 BuildJob attempt 血缘读取；创建者及转换时间由 ReleaseOperation/AuditEvent 记录，不在 Schema 对象复制。

职责：DRAFT、VALIDATING、BUILDING、OFFLINE_EVALUATING、AWAITING_APPROVAL、READY_TO_RELEASE、FAILED、CANCELLED、SUPERSEDED 的准备和重试。详细流转见[发布状态机](./release-state-machine.md)。

只有 Artifact 完整、必需 EvaluationRun 合格后才能创建 PackageRelease；创建 Release 和 Workflow 进入 AWAITING_APPROVAL 在同一事务完成。

### 4.8 PackageRelease

| 字段 | 说明 |

|---|---|

| id, tenantId, workflowId | 发布身份和准备血缘 |

| rolePackageId, rolePackageDigest | 固定岗位包 |

| artifactId, contentDigest | 固定最终产物 |

| evaluationRunId, evaluationBindingDigest | 固定最终评估及其绑定 |

| approvedScope, rolloutPolicy | 固定批准范围和灰度策略快照 |

| riskSummaryDigest, approvalPolicyVersion | 风险摘要的 digest 和审批策略版本 |

| status, pausedFrom, blockingReasons, revision | 状态、暂停来源、阻断原因和 CAS 修订号 |

| activeApprovalRoundId, signatureId | 当前审批投影和签名引用 |

| operationKind, rollbackOfReleaseId, targetReleaseId | NORMAL/ROLLBACK 类型及回滚血缘 |

字段名、null 规则和枚举以 Schema `packageRelease` 为准。创建/激活/替代时间及操作者由 ReleaseOperation/AuditEvent 记录，不在该不可变业务对象重复存储。

不变量：artifact、evaluation、approvedScope、risk 等签名内容创建后不可原地修改；revision 只用于状态和操作元数据，不代表可修改签名内容。

### 4.9 ReleaseBatch 与 ReleaseTarget

ReleaseBatch 字段以 Schema 为准：id、tenantId、packageReleaseId、batchNo、algorithmVersion、candidateAssignmentIds、candidateSnapshotDigest、targetAssignmentIds、plannedTargetCount、cumulativeTargetBps、onlineGateVersionId、onlineGateDigest、rolloutPolicyDigest、minSampleSize、observationWindowSeconds、maxFailureCount、sampleCount、onlineDecision、policyDecisionStatus、status、revision。`batchNo` 从 1 起连续编号；百分比只以 1..10000 basis points 表示。批次状态只使用 PLANNED／DISPATCHING／CONVERGING／EVALUATING／SUCCEEDED／BLOCKED／CANCELLED；部分成功由 ReleaseTarget 结果集合推导，不另造 batch status。

ReleaseTarget 字段以 Schema 为准：id、tenantId、packageReleaseId、batchId、assignmentId、runtimeInstanceId、desiredReleaseId、desiredArtifactId、desiredDigest、observedReleaseId、observedArtifactId、observedDigest、observedState、assignmentReady、sourceAssignmentRevision、readyReasonCodes、observedAt、lastErrorCode、revision。它是 Fleet Assignment 的只读回执投影，客户端不能直接写 assignmentReady。

不变量：批次开始后候选集与目标集冻结；新增 Assignment 只能进入后续批次且不得超出 approvedScope。candidateAssignmentIds 是经 scope/权限/能力过滤后的完整候选快照，candidateSnapshotDigest 绑定 selectorDigest 与逐 Assignment revision/capability/dependency/runtime 摘要；targetAssignmentIds 必须是该集合的确定性子集，plannedTargetCount 等于目标数。onlineGateVersionId/Digest 必须与 PackageRelease.rolloutPolicy 相同。部分成功时 batch.status=BLOCKED、onlineDecision=FAILED；是否有部分成功由 ReleaseTarget 集合计算，不能写入 Schema 外的新状态。

### 4.10 ReleaseOperation、Outbox 与 AuditEvent

ReleaseOperation：id、tenantId、releaseId、operationType、actorKind、actorId、method、routeTemplate、idempotencyKey、requestHash、expectedRevision、requestedBy、authzDecisionId、status（ACCEPTED／APPLIED／REJECTED／COMPLETED／FAILED）、responseSnapshot、createdAt／completedAt。幂等唯一键采用六段 SEC 共享键；requestHash 单独存储。

- 按 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段唯一；requestHash 不同返回 409，不进入唯一键。

- ACCEPTED 只表示命令合法受理；APPLIED 只表示控制面 Desired／状态已写；COMPLETED 对需要节点收敛的操作必须由 Observed 证据驱动。

- Outbox 与业务事务同写，事件带 eventId、aggregateId、revision、payloadHash，不携带秘密。

- AuditEvent 记录命令、PDP、审批、状态前后值、错误和关联 evidenceRef，不允许修改历史。

### 4.11 RollbackRelease 与 BusinessCompensation

Rollback 不新增另一种存储类型，而是 `PackageRelease(operationKind=ROLLBACK)`：

- rollbackOfReleaseId：被撤下的当前 Release；

- targetReleaseId：恢复目标的历史 Release；

- 新 releaseId、新 revision、新 ApprovalRound、新签名和新批次；

- 可复用 target Artifact，但必须重新校验存在性、digest、Runtime 兼容和评估适用性。

BusinessCompensation 是独立业务契约引用：id、originalTaskRunId、businessTransactionId、compensationType、idempotencyKey、approvalRoundId、status、businessReceipt、executedBy、timestamps。Release 域只保存关联，不自动执行或宣称完成。

## 5. Canonicalization 与 digest 契约

### 5.1 共同规则

1. 使用固定 `canonicalSchemaVersion`；UTF-8、无 BOM、JSON 对象键按 Unicode 码点排序、数组仅在有明确规范时排序。

2. 数字、空值、可选字段、路径分隔符和换行规则必须在契约测试中固定；禁止依赖数据库 JSONB 输出顺序。

3. 文件路径使用相对 POSIX 风格，拒绝绝对路径、`..`、重复规范化路径和符号链接逃逸。

4. digest 显示带 `sha256:` 前缀；签名 payload 是 canonical bytes，不是格式化后的 UI JSON。

5. 算法或 canonicalSchemaVersion 变化创建新对象和新信任链，不原地改写旧 digest。

### 5.2 三种 digest 的职责

| 值 | 输入 | 用途 | 不能替代 |

|---|---|---|---|

| packageDigest | 完整 RolePackage＋闭包＋知识＋策略＋Runtime 范围 | 固定构建输入 | Artifact 内容或审批范围 |

| contentDigest | 完整 ArtifactManifest，含逐文件 objectDigest | 固定 Artifact 内容和节点下载身份 | 业务质量或审批 |

| evaluationBindingDigest | Artifact＋dataset＋gate＋runtime＋baseline＋输入快照 | 判断评估适用性 | 评估一定 passed |

| payloadHash | 完整 ApprovalRound payload | 审批和签名身份 | 节点 ready 或部署回执 |

## 6. 构建与对象存储设计

### 6.1 构建顺序

1. 读取 RolePackage 和闭包快照，复核 tenant、digest 和资产状态。

2. 查 compatibilityMatrix：compiler、runtime、Asset kind／版本、DSH 能力均兼容。

3. 对全部输入执行秘密扫描和 secretRef 校验；发现明文即 FAILED。

4. 在隔离构建目录规范化输入，执行固定版本 Compiler，记录脱敏日志。

5. 扫描全部产物文件；计算 size／objectDigest，上传对象存储并校验回读。

6. 生成 canonical Manifest、contentDigest 和 sourceProvenance。

7. 同事务写 BuildArtifact、BuildJob SUCCEEDED 和 Outbox；对象上传失败则不创建可发布 Artifact。

8. 对相同 buildInputDigest 的重复构建写 BuildComparison，比较 Manifest 和逐文件 digest；差异必须分类解释。

### 6.2 失败与清理

- 临时文件和未完成对象按保留策略清理；失败日志保留脱敏证据。

- DB 成功而事件投递失败由 Outbox 重试；对象存储成功而 DB 失败的孤儿对象可异步回收，不影响已引用对象。

- 重试不覆盖旧 BuildJob／日志；取消只对尚未 FINALIZING 的任务有效。

- 对象存储不支持真正条件写时，以 objectDigest 寻址＋回读校验＋DB 唯一约束兜底。

## 7. 评估、审批与失效设计

### 7.1 审批前置条件

- Artifact 当前 contentDigest 与 Manifest 一致；

- 所有必需 EvaluationRun 类型合格，且 evaluationBindingDigest 与 Release 预定绑定一致；

- approvedScope 在 RolePackage Runtime 范围、租户和申请人权限内；

- riskSummary、approvalPolicyVersion、expiresAt 完整；

- 当前没有同内容的有效审批轮次，或按命令幂等返回原轮次。

### 7.2 失效矩阵

| 事件 | Evaluation 适用性 | ApprovalRound | Release 处理 |

|---|---|---|---|

| Artifact 内容变化 | STALE／新 Artifact 无当前评估 | STALE | 必须新 Release |

| dataset／gate／runtime／baseline 变化 | STALE | 若预定绑定变化则 STALE | 新评估；内容绑定不可变时新 Release |

| approvedScope 任何变化 | 可保留，但需策略复核 | STALE／SUPERSEDED | 新 Release，禁止原地改签名内容 |

| riskSummary 变化 | 不变 | STALE | 新 Release 或经 ADR 明确的新轮次，默认新 Release |

| approvalPolicyVersion 变化 | 不变 | STALE | 同内容新 ApprovalRound；按 SEC 决策是否需新 Release |

| 审批到期／审批人撤权 | 不变 | EXPIRED／STALE | 阻止新部署和恢复，可开新轮次 |

| 密钥轮换 | 不变 | 不自动失效审批 | 按轮换协议验证旧签名／重新签名，保留审计 |

| 重复同 payload 命令 | 不变 | 返回当前轮次 | 不新增有效签名 |

### 7.3 签名与轮换

- v2 签名 payload 包含本设计 §7.1 的全部绑定和 payloadHash。

- 节点信任配置包含 keyId、algorithm、notBefore／notAfter、撤销状态；未知、过期、撤销 key 均拒绝。

- 轮换采用新 key 发布→节点信任更新→控制面切换签名→旧 key 重叠期→撤销的顺序；重叠期由 SEC／Human 决定。

- 重签必须引用同一 approvalRound 和 payloadHash，并保留旧签名记录；不得借轮换修改审批内容。

## 8. 核心时序

### 8.1 RoleDefinition 编辑与 RolePackage 冻结

1. UI GET RoleDefinition，保存 etag／revision。

2. PUT 携带 If-Match；API 做 PDP、Schema 校验和 revision 条件更新。

3. revision 不匹配返回 409 和当前 revision，不自动覆盖。

4. 冻结时 UI 只提交 roleId、expectedDefinitionRevision、versionLabel 和编辑期选择。

5. RBR 调 AST 解析权威闭包，SEC 复核使用权，EVA／策略引用复核。当前 AST 响应缺 closureSnapshotId、Knowledge、compatibility、ACL decision 等 RBR 所需字段；C-06 对应扩展或权威关联响应获接受前冻结必须失败关闭。

6. 只有 AST/RBR 映射完成且全部守卫通过时，计算 packageDigest 并写不可变 RolePackage 和血缘；后续 RoleDefinition 编辑不影响此包。

### 8.2 构建、评估与 Release 创建

1. ReleaseWorkflow VALIDATING 后创建 BuildJob。

2. BuildJob SUCCEEDED 产生不可变 Artifact，Workflow 进入 OFFLINE_EVALUATING。

3. EVA 以完整绑定运行必需评估，RBR 只接受合格且适用的 Run。

4. 在同一事务创建 PackageRelease(PENDING_APPROVAL)、ApprovalRound(PENDING) 和 Workflow AWAITING_APPROVAL。

5. 审批通过后写 Decision、Signature、Release APPROVED 和 Workflow READY_TO_RELEASE。

6. 此时仍没有任何节点部署事实。

### 8.3 灰度批次

1. 操作者提交 start-canary，带 Idempotency-Key 和 If-Match。

2. Release Service 重验审批／签名／评估／范围，解析 selector 并冻结第一批 Assignment 集。

3. 同事务创建 Batch／Target、ReleaseOperation 和 Assignment Desired 更新／Outbox。

4. Node Agent 验签、下载、校验和激活，Fleet 上报 Observed。

5. Fleet 计算 Assignment ready；Release Projector 更新 Target 回执。

6. 当前批全部 ready 后进入 ONLINE_EVALUATING；样本和观察窗合格才允许 ROLLOUT。

7. 任一默认阻断失败、drift 或样本不足均记录范围并阻止下一批。

### 8.4 暂停与恢复

1. pause 以更高 revision 记录操作，Release 进入 PAUSED 并保存 pausedFrom／reason。

2. 停止创建新批次；相关 Assignment Desired acceptNewTasks=false，新 TaskRun 被拒绝。

3. 已 RUNNING TaskRun 不终止，已完成事实不改写。

4. resume 不能简单回写 pausedFrom：必须重新检查审批有效期、签名 key、评估绑定、目标 drift、在线 Gate 和 Fleet 健康。

5. 检查通过后回到可执行状态；失败则保持 PAUSED 并追加 blockingReasons。

### 8.5 回滚

1. 操作者提交当前 Release ID、targetReleaseId、原因、Idempotency-Key 和 expectedRevision。

2. 创建新 rollback PackageRelease，记录 rollbackOfReleaseId 和 targetReleaseId，不修改历史 Release 内容。

3. 校验 target Artifact 完整、签名信任、Runtime／节点兼容和评估可复用性；按紧急或普通策略审批。

4. 冻结回滚目标 Assignment 集，切换 Desired 到 rollback Release。

5. 节点逐个激活并上报 Observed；未收敛目标明确失败，不提前标记全部成功。

6. 回滚 Release 全部必需目标 ready 后 ACTIVE，被撤下 Release 标记 SUPERSEDED。

7. 旧 RUNNING TaskRun 保持原版本；旧 PENDING 在派发时因 Assignment 不再匹配而失败关闭；新 TaskRun 只走 ready 的 rollback Assignment。

8. 若存在外部写入，只创建补偿待办／关联，不自动重放，不将配置回滚写成业务补偿完成。

## 9. 权限与安全矩阵

所有 actor 来自服务端认证上下文；下表中的“允许”仍需租户和对象级 PDP。

| 操作 | Role Editor | Builder | Evaluator | Release Approver | Release Operator | Auditor | Node Identity |

|---|---|---|---|---|---|---|---|

| 编辑 RoleDefinition | 允许 | 否 | 否 | 否 | 否 | 只读 | 否 |

| 冻结 RolePackage | 允许 | 可分离 | 否 | 否 | 否 | 只读 | 否 |

| 发起构建 | 可选 | 允许 | 否 | 否 | 否 | 只读 | 否 |

| 提交评估 | 否 | 否 | 允许 | 否 | 否 | 只读 | 否 |

| 审批／拒绝 | 否 | 默认否 | 默认否 | 允许且受职责分离 | 默认否 | 只读 | 否 |

| 灰度／暂停／恢复 | 否 | 否 | 否 | 不单独允许 | 允许，需有效审批 | 只读 | 否 |

| 回滚 | 否 | 否 | 否 | 按紧急策略 | 允许，需回滚审批 | 只读 | 否 |

| 下载 Artifact | 按权限 | 按权限 | 按权限 | 按权限 | 按权限 | 元数据只读 | 仅分配目标且验签 |

| 写 Observed | 否 | 否 | 否 | 否 | 否 | 只读 | 仅自身实例／Assignment |

额外约束：

- PDP 返回 authzDecisionId 并进入审计；UI 隐藏按钮不是权限控制。

- 职责分离至少阻止 RolePackage 提交者或构建者单独批准自己的 Release；双人规则由 Human／SEC 决定。

- 节点不能写 Release、Approval、Batch 结果或任意 Assignment；只能写自身允许的 Observed。

- 审计和日志只记录 secretRef／查找位置，不记录秘密正文。

### 9.1 RBR Action 候选命名与权限边界

SEC 跨域 canonical Action 形状为 `<domain>.<noun>.<verb>`，当前没有已接受的共享 `action-registry.json`。下表仅给符合三段格式的 RBR 候选别名，**不是注册事实或已接受 ADR**；旧四段以上名称不应写入 SEC ApprovalRequest。C-01 保持 OPEN，直到 SEC/Manager 提供唯一注册表、兼容映射和共享向量。资源动作不能用页面按钮代替 PEP；每次拒绝写 SEC 授权 `decisionId`（RBR 审计字段名 `authzDecisionId`）、effect、reasonCode 和 policyDigest。

| Proposed Action | 资源与允许主体 | 实际 PEP | 拒绝／审计 | 旧名候选适配 |

|---|---|---|---|---|

| `rbr.role.read/create/update` | RoleDefinition；Editor 或 owner | v1 route PEP + service tenant/resource check | 403/404，审计对象 ID、revision | 旧 `role.manage` 必须拆为 read/write 并由 SEC 明确迁移，不默认授予 |

| `rbr.package.read/create/consume` | RolePackage；Editor/Builder 分权 | Package route + AST closure authorization | closure/version/asset Decision ID 进入审计 | `role.build` 仅候选映射 create/consume，不映射 read |

| `rbr.workflow.create/read/validate/cancel/replace` | ReleaseWorkflow；Builder/Owner | v1 route + revision CAS service | workflow ID、attempt、拒绝码 | 无隐式旧别名 |

| `rbr.artifact.build/read/download` | BuildJob/Artifact；Builder 或按 scope 授权者 | compiler service / object store download PEP | artifact/content digest、命中策略；secret 不写日志 | read 的 metadata/content 细分由对象 scope 决定；下载必须单独授权 |

| `rbr.evaluation.create/read` | EvaluationRun；Evaluator 或服务身份 | EVA service PEP + artifact tenant/scope check | evaluationBindingDigest、gate 和 evidence level | 无 legacy 别名 |

| `rbr.approval.create/read/consume` | ApprovalRound 业务请求；Builder/Release Owner | RBR route 创建 SEC request；consume 由 SEC PEP 核验 | Round/SEC request correlation ID、唯一 execution receipt | `release.approve` 不能直接转成 Decision |

| `rbr.release.execute` | SEC ApprovalRequest 中被批准的业务 Action | SEC approval/consume PEP；签名服务另验 payloadHash | request/decision/actionExecution/payload IDs | 旧 `role.execute` 语义不明，拒绝泛化 |

| `rbr.rollout.create/advance` | PackageRelease 与冻结候选集；Release Operator | RBR state machine service + Fleet target recheck | `resourceRef`、`dataScope`、approvedScope.selectorDigest、policy/gate/window、batchNo | 无 legacy alias |

| `rbr.release.create/start/pause/resume/rollback` | PackageRelease；Builder/Operator / configured emergency principal | RBR PEP + SEC/Fleet/EVA revalidation | reason、revision、blockers、前后状态、source/target 血缘 | rollback 必须新建并重新审批 |

| `rbr.target.read` / `rbr.assignment.read` | 发布目标和 Assignment 投影；按 tenant/scope | RBR read PEP；Fleet 是 ready authority | Desired/Observed/generation/ready 来源 | read 不授予对象正文或控制权 |

| 无 RBR `assignment.ready.write` / `assignment.observed.write` | ready/Observed 属于 Fleet/Node | Fleet PEP；Node 身份只写自身 receipt | RBR API 拒绝 403/405 并审计 | 不兼容任何旧写接口 |

Principal 只接受 SEC canonical `human/node/service/runtime`；旧主体枚举 `user` 只能在受控身份适配器边界映射为 `human`，不能出现在共享 JSON。旧名 `asset.consume` 与 `asset.content.read` 归 AST Action 表；RBR 仅传递 AST resource/version 授权结果。SEC 最终要给出唯一注册表、旧名兼容期、拒绝未知 Action 的策略和回滚方式；直到接受前，上表所有候选均未注册。

## 10. API 契约草案

### 10.1 通用约定

- 所有写操作要求 Idempotency-Key；聚合更新要求 If-Match 或 expectedRevision。

- 成功返回对象、revision 和适用时 operationId；异步操作返回 202，不伪装已完成。

- 400 表示格式错误，401 未认证，403 PDP 拒绝，404 租户内不可见，409 revision／状态／幂等冲突，410 已消费或明确过期资源，422 内容／依赖／兼容／评估语义不满足。

- 错误结构：`error.code`、`message`、`details`、`currentRevision`、`blockingReasons`、`traceId`；不得回显秘密。

- 常用错误码：`REVISION_CONFLICT`、`IDEMPOTENCY_PAYLOAD_MISMATCH`、`DEPENDENCY_NOT_CLOSED`、`ASSET_VERSION_NOT_EXACT`、`ASSET_ACCESS_DENIED`、`INCOMPATIBLE_RUNTIME`、`SECRET_DETECTED`、`ARTIFACT_DIGEST_MISMATCH`、`EVALUATION_STALE`、`APPROVAL_STALE`、`APPROVER_CONFLICT`、`RELEASE_STATE_CONFLICT`、`APPROVED_SCOPE_EXCEEDED`、`ASSIGNMENT_NOT_READY`、`INSUFFICIENT_EVIDENCE`。

### 10.2 岗位与构建

| 方法与路径 | 语义 | 关键约束 |

|---|---|---|

| POST `/api/v1/roles` | 创建 RoleDefinition | revision=1，服务端 owner／tenant |

| GET `/api/v1/roles/{id}` | 读取定义和 ETag | 对象级读权限 |

| PUT `/api/v1/roles/{id}` | 全量编辑 | If-Match，409 不覆盖 |

| POST `/api/v1/roles/{id}/packages` | 冻结 RolePackage | expectedDefinitionRevision，服务端闭包 |

| GET `/api/v1/role-packages/{id}` | 读完整包、闭包和 digest | 不接受客户端改 digest |

| POST `/api/v1/release-workflows` | 从 RolePackage 发起准备流程 | 幂等创建 |

| POST `/api/v1/build-jobs` | 创建构建任务 | packageDigest、compiler、runtime 固定 |

| GET `/api/v1/build-jobs/{id}` | 查询状态、日志引用和错误 | 日志脱敏 |

| POST `/api/v1/build-jobs/{id}:retry` | 新 attempt | 不覆盖旧记录 |

| GET `/api/v1/build-artifacts/{id}/manifest` | 读取 canonical Manifest | 返回 contentDigest／ETag |

| GET `/api/v1/build-artifacts/{id}/comparisons` | 重复构建比较 | 差异需解释 |

现有 POST `/build-artifacts` 在弃用窗口内可作为 BuildJob 同步适配器，但响应必须包含 jobId，不得绕过对象存储和扫描。

### 10.3 评估与审批

| 方法与路径 | 语义 | 关键约束 |

|---|---|---|

| POST `/api/v1/evaluation-runs` | 创建版本化评估 | dataset／gate／runtime 为权威 ID |

| GET `/api/v1/evaluation-runs/{id}` | 查询结果和 applicability | staleReasons 明确 |

| POST `/api/v1/package-releases` | 从合格 Workflow 创建 Release | 最终 Artifact＋合格评估必需 |

| GET `/api/v1/package-releases/{id}` | 读取 Release、审批和阻断原因 | 不把状态当 ready |

| POST `/api/v1/package-releases/{id}/approval-rounds` | 新审批轮次 | 固定 payloadHash |

| GET `/api/v1/approval-rounds/{id}` | 查看 payload、决策和签名 | 完整审计权限 |

| SEC ApprovalRequest decision API | SEC 唯一审批或拒绝入口 | Principal/Decision、职责分离、过期和 authzDecisionId 由 SEC 服务端派生；RBR 不写 Decision |

| POST `/api/v1/package-releases/{id}/signatures:rotate` | 按 SEC 策略重签 | 同 payloadHash，旧签名保留 |

旧 `/package-releases/{id}/approve` 只能在适配层转换到 ApprovalRound；不得继续接收客户端 approverId。

### 10.4 发布执行与回滚

| 方法与路径 | 语义 | 关键约束 |

|---|---|---|

| POST `/api/v1/package-releases/{id}/batches` | 创建首批 | If-Match＋scope＋目标冻结 |

| POST `/api/v1/package-releases/{id}/online-evaluations` | 创建／读取在线窗口 | 不直接传 passed |

| POST `/api/v1/package-releases/{id}/advance` | 创建下一批 | 当前批 Gate 和 Observed 合格 |

| POST `/api/v1/package-releases/{id}/complete` | 服务端完成激活 | 全部必需目标 ready 且 Gate PASS；Operator 不可直接设 ACTIVE |

| POST `/api/v1/package-releases/{id}:pause` | 暂停 | reason 必需，停止新接单 |

| POST `/api/v1/package-releases/{id}:resume` | 重验后恢复 | 不跳过任何门禁 |

| POST `/api/v1/package-releases/{id}:rollback` | 创建 rollback Release | targetReleaseId＋独立审批 |

| GET `/api/v1/package-releases/{id}/batches` | 批次与结果 | 样本不足明确 |

| GET `/api/v1/release-batches/{id}/targets` | Desired／Observed／错误 | 不允许客户端写 ready |

| GET `/api/v1/release-operations/{id}` | 命令受理到完成状态 | 五种事实分开 |

| POST `/api/v1/business-compensations` | 独立补偿申请 | 业务 Owner／SEC 契约，非自动回滚 |

## 11. 数据 Schema 与 Migration 设计

### 11.1 逻辑表和关键约束

| 表 | 关键唯一约束／外键 | 必要兜底 |

|---|---|---|

| role_definitions | (tenant_id,id) 唯一 | revision>=1，definition_json 非空 |

| role_packages | (tenant_id,id)、(tenant_id,role_id,version_label) 唯一 | package_digest 非空；冻结内容禁改 trigger |

| dependency_closure_snapshots | dependency_digest、AST 来源引用 | 快照不可变 |

| build_jobs | (tenant_id,id)、幂等键唯一 | 状态 CHECK，artifact 仅成功时关联 |

| build_artifacts | content_digest、manifest_ref 唯一策略 | 不可变 trigger，Manifest 外键 |

| artifact_objects | (object_digest,size) 唯一 | 保留／引用计数，防误删 |

| build_comparisons | 两 BuildJob 外键 | 差异分类非空 |

| evaluation_runs | artifact＋digest 外键 | binding digest 非空；历史不可改结果 |

| release_workflows | rolePackage／currentBuild／evaluation／release 外键 | 状态和 revision CHECK |

| package_releases | artifact、evaluation、workflow 外键 | rollback 自外键；签名内容禁改 |

| approval_rounds | (release_id,round_no) 唯一 | payload_hash／expires_at 非空 |

| approval_decisions | round 外键，策略所需唯一决策 | actor 服务端派生，追加式 |

| release_signatures | (approval_round_id,payload_hash,key_id) 约束 | 与 Release digest 一致 |

| release_batches | (release_id,batch_no) 唯一 | 目标快照、门禁、revision 非空 |

| release_targets | (batch_id,assignment_id) 唯一 | Assignment／实例外键，Observed 只读投影 |

| release_operations | (release_id,operation_type,idempotency_key) 唯一 | request_hash、expected_revision 非空 |

| outbox／audit_events | eventId 唯一 | 追加式、关联 revision／payloadHash |

### 11.2 additive Migration 顺序

1. **扩展**：新增 nullable 列、新表、索引和约束所需对象；旧代码继续运行。

2. **双写／回填**：新代码写完整闭包、Manifest、绑定和审批轮次；旧对象按只读任务回填，不能计算完整 digest 的标记 LEGACY_LIMITED，不伪造。

3. **新读路径**：UI／API 优先读新对象，旧读路径保留；对 Legacy 明示能力受限并禁止新生产发布。

4. **切换**：契约测试、隔离 PostgreSQL Migration 和旧节点兼容通过后，切换新写路径；旧 approve／transition 只走适配器。

5. **观察**：保留旧表／列和回退开关，观察窗口由 Manager 决定。

6. **收缩**：仅在独立 ADR 和备份／恢复验证后删除旧路径；本任务不授权 DROP。

### 11.3 数据库一致性与回退

- Release transition 使用 `WHERE id=? AND revision=? AND status=?`，同事务写 Operation／Outbox／Audit。

- 审批决策、签名和 Release APPROVED 必须原子；Assignment 外部副作用经 Outbox，不在 DB 事务内做远程调用。

- 数据回退只切回兼容读代码，不回滚已追加审计，不删除新对象；旧代码无法理解的新状态必须停止发布而不是误读为 APPROVED。

- 对象存储回滚只解除新引用，不删除仍被 Artifact 引用的对象。

## 12. UI 设计

### 12.1 Role Studio

- 完整编辑职责、输入输出、编排、模型、上下文、策略、配额、评估和验收；显示 revision。

- 保存冲突展示“我的版本／服务端版本”，由用户显式重新基于最新 revision 保存，不自动覆盖。

- 冻结前显示精确依赖、知识快照、deprecated／ACL／兼容问题和 packageDigest。

- 已冻结包只读，提供“基于此包创建新 RoleDefinition revision／新包”，无编辑后门。

### 12.2 构建、评估与审批中心

- BuildJob 状态、attempt、日志、兼容矩阵、秘密扫描摘要、逐文件 Manifest 和重复构建比较。

- EvaluationRun 显示 artifactId／完整 digest、dataset／gate／runtime／baseline、证据类型、指标、applicability 和 staleReasons。

- ApprovalRound 显示 roundNo、完整 payloadHash、approvedScope、风险、policyVersion、expiresAt、决策者和 authzDecisionId。

- 对失效审批显示具体变化，不提供“忽略失效继续”按钮。

### 12.3 Release 控制台

- 状态时间线区分：命令受理、审批通过、Desired 已写、Observed 已回、Assignment ready。

- 批次视图显示 selector 快照、目标数、比例、成功／失败／待收敛范围、样本量、观察窗和阻断原因。

- 每个目标显示 Assignment、实例、Desired／Observed artifactId＋完整 digest、最后回执、readyEvidence 和 lastError。

- pause／resume／rollout／activate／rollback 均显示 revision、危险操作二次确认和原因输入。

- 回滚页明确旧 RUNNING、旧 PENDING、新任务的处理，以及“外部业务写入未因配置回滚撤销”。

### 12.4 异常和可访问性

- 无权限、加载失败、超时、部分数据、异步操作中和 409 冲突都有独立状态，不以空列表冒充无数据。

- 长 digest 默认缩略但必须可复制完整值；所有异步按钮防重复提交并跟踪 operationId。

- 键盘、焦点、颜色之外的状态文本和错误提示纳入浏览器验收。

## 13. 非功能设计

以下数值均为**建议目标，待容量与安全评审**，不是当前达标声明。

| 维度 | 设计措施 | 建议验证目标 |

|---|---|---|

| 确定性 | 固定 canonicalization、排序、时间戳和构建环境 | 同输入重复构建 digest 一致；差异可解释 |

| 性能 | 批次分页、目标投影异步更新、digest 流式计算、对象存储并发上限 | 单批目标解析和 Observed 投影延迟待容量评审 |

| 可用性 | Outbox 重试、BuildJob attempt、操作幂等、对象存储回读 | 重复命令不重复部署；依赖故障不丢审计 |

| 安全 | PDP、职责分离、完整签名、秘密扫描、最小节点权限 | 越权、篡改、未知 key、明文秘密全部失败关闭 |

| 可观测性 | traceId 贯穿 Workflow／Build／Release／Assignment／TaskRun | 可从 UI 定位阻断对象和证据 |

| 保留 | 不可变审计、Artifact 引用保留、日志脱敏 | 保留期限由 Human 决定 |

| 兼容 | additive Migration、旧 API 适配、旧节点契约测试 | 升级与回退均不误读新状态 |

| 长期运行 | 心跳新鲜度、drift、离线重连、事件乱序处理 | E3 soak 未执行前不声称满足 |

事件处理必须幂等，按 aggregate revision 丢弃旧投影；乱序 Observed 不得把新 ready 覆盖成旧状态。

## 14. 方案比较与推荐

| 方案 | 优点 | 缺点／风险 | 结论 |

|---|---|---|---|

| A. 原地修改已批准 Release＋节点 previous 回滚 | 改动表面较小 | 审批签名失真、范围难审计、节点局部状态不能代表控制面、旧任务边界不清 | 拒绝 |

| B. 不可变 Release＋独立 ApprovalRound＋新 rollback Release | 血缘、失效、审计和并发清晰；可重放和兼容现有 Assignment | 需要新表、适配层和完整 Migration，实施量较大 | **推荐** |

| C. 引入外部工作流 Orchestrator 管理全部状态 | 通用编排能力强 | 新基础设施、双重状态权威、迁移和运维成本高 | 当前拒绝 |

| D. 多 active Artifact 并行实现“无缝”回滚 | 理论上减少切换中断 | 违反 ADR 0005，节点资源和路由复杂，超出本任务 | 当前拒绝，需另立 ADR |

推荐 B 的关键不是增加状态数量，而是让每类事实只有一个权威来源，并保证所有变化可追溯、可重审批、可失败关闭。

## 15. 跨域契约、开放问题与实施前置

### 15.1 契约前置

- AST（C-06 目标契约提案，尚非当前接口，也尚未被跨域接受）：`resolveRoleClosure` 需要返回不可变闭包、dependencyDigest、deprecated／ACL／compatibility 结果和知识快照。当前权威响应字段及缺项见 §4.2 与 [data-structures.md](./data-structures.md) §2.2；这些目标字段未由 AST 扩展或权威关联响应提供并获接受前，RBR 冻结必须返回 `C06_CONTRACT_INCOMPLETE`，不得按该目标态假定其已可调用。

- SEC：PDP、principal、authzDecisionId、approvalPolicyVersion、职责分离、撤权／过期和 key rotation。

- EVA：Dataset／Gate 版本、evaluationBindingDigest、质量／安全结论、在线窗口和 insufficient_evidence。

- Fleet：Assignment 原子 Desired 更新、ready 证据、接单拒绝、心跳新鲜度和旧 PENDING 失败关闭。

- Runtime：完整 Artifact 校验、单 active Artifact、激活失败恢复旧版和结构化 Observed。

### 15.2 Human 决策

紧急回滚审批、双人职责分离、灰度阈值／样本／观察窗、旧 PENDING 策略、证据保留和生产范围、Migration 弃用窗口、密钥轮换责任方。完整说明见[差距分析](./gap-analysis.md) §7。

### 15.3 实施约束

唯一 Full-stack 主责按[实施切片](./implementation-slices.md)串行交付；共享 `v1.ts`、`asset-production.ts`、`approvals.ts`、`fleet-v1.ts`、`index.ts`、Console 共享类型和 Migration 入口由 Manager 排序。任何跨域契约未评审前，不以本地临时实现替代权威来源。

## 16. 端到端主线：岗位编辑到可观察的回滚收敛

本节把页面、API、权威对象、权限、状态和审计接成一条可实现的业务路径。对象字段以 data-structures.md 和 data-contracts.schema.json 为准；本节定义跨对象约束。所有动作先由服务端认证上下文派生 Principal，再由 SEC PDP 检查 tenant、资源范围和 Action。客户端传来的 actor、tenant、digest、ready 和目标闭包都不是事实来源。

| 步骤／页面 | 命令与 Action | 读取／写入对象 | 成功后显示 | 失败与审计 |

|---|---|---|---|---|

| 1. Role Studio 编辑 | PUT /api/v1/roles/{id}，If-Match；rbr.role.update | RoleDefinition revision 增加；RolePackage 尚不存在 | 保存 revision、definitionDigest | 409 REVISION_CONFLICT 返回当前 revision 与字段差异；403 不泄露跨租户正文；记录 authzDecisionId |

| 2. 固定精确资产 | POST /api/v1/roles/{id}/packages；候选 rbr.package.create | 服务端请求 AST resolveRoleClosure 并校验精确 AssetVersion；C-06 字段扩展/权威映射接受前返回 `C06_CONTRACT_INCOMPLETE`，不得生成 RolePackage | 接受后固定 closure/Knowledge/ACL/compatibility 引用、dependencyDigest、packageDigest 和不可编辑标识 | latest、越权、缺失、deprecated、不兼容或跨域字段未提供均原子失败；Audit 记录版本 ID 和拒绝码 |

| 3. 建立 Workflow | POST /api/v1/release-workflows，幂等键；rbr.workflow.create | ReleaseWorkflow 固定 rolePackageId/packageDigest、requested runtime；revision=1 | DRAFT 工作流详情 | 同键异载荷 409；租户或角色不匹配 403 |

| 4. 确定性构建 | POST /api/v1/release-workflows/{id}:validate-build；rbr.artifact.build | Workflow→VALIDATING→BUILDING；BuildJob、ArtifactManifest、逐文件 StoredArtifactObject | 每个文件 path/objectDigest/size、manifestDigest、完整 contentDigest、compiler/runtime 版本 | 权限在 freeze/build 两次复核；路径别名、秘密、上传回读不符失败关闭，保留 BuildJob 错误和脱敏日志 |

| 5. 最终 Artifact 评估 | POST /api/v1/build-artifacts/{id}/evaluations；rbr.evaluation.create | EvaluationRun 固定 artifactId/contentDigest/datasetDigest/gateDigest/runtimeVersion/baselineDigest，计算 evaluationBindingDigest | 评估结论和精确绑定；页面比较当前绑定是否一致 | 任一版本变化为 stale；FAIL／INCONCLUSIVE／不适用不生成可审批 Release；审计失败码 |

| 6. 创建审批事实 | POST /api/v1/package-releases，rbr.release.create | 先以 correlationId 幂等创建 SEC ApprovalRequest；随后 RBR 本地事务写 PackageRelease=PENDING_APPROVAL、ApprovalRound.secApprovalRequestId、Operation、Outbox 和 AuditEvent。若 SEC 与 RBR 共库且由同一服务事务拥有，可合并；分服务时 SEC pending request 先创建但无执行权，RBR 本地事务失败时按 correlationId 撤回/对账，不向 UI 报“申请已完成” | payloadHash、approvedScope 摘要、过期时间、审批人职责分离要求 | 跨服务不能在本地事务伪造 SEC Decision；SEC 不可用时保留未提交命令或安全失败，不能显示已申请 |

| 7. SEC 决策和签名 | SEC approve/deny；rbr.approval.consume 仅消费获批 request | SEC ApprovalRequest、ApprovalDecision、授权 Decision 和 ActionExecution 分别是请求、审批意见、PEP 授权和消费执行的唯一事实；RBR ApprovalRound 只投影状态/关联 ID；ReleaseSignature 绑定 payloadHash | PENDING／APPROVED／REJECTED／STALE／SUPERSEDED／EXPIRED／REVOKED／CONSUME_PENDING／CONSUMED，加 reasonCode、requestId、decisionId、actionExecutionId | 自审、范围不符、过期、撤销、payload 改变和 nonce 重放拒绝；审批批准≠发布成功 |

| 8. 首批 Desired→Observed | POST /api/v1/package-releases/{id}/batches，rbr.release.start；If-Match+Idempotency-Key | 锁 PackageRelease；创建 batchNo=1 的 ReleaseBatch、ReleaseTarget；Fleet 对各 Assignment 写 Desired 与 Outbox | Desired 和 Observed 分列显示；只有 Fleet 计算的 Assignment.ready=true 才算收敛 | 每目标保留失败码和 attempt；batchNo 从 1 起；同批并发唯一键/CAS 只允许一个首批；任何硬失败暂停且阻止下一批 |

| 9. 在线评估和扩批 | POST .../advance；rbr.rollout.advance | 在线 EvaluationRun 绑定 release/contentDigest/scope/window/sample；合格后按冻结目标快照创建下一批 | 样本数、窗口起止、failCount/rate、Gate version、下一批目标数 | 样本不足/窗口未结束/阈值为 null/策略 digest 变化：403/409 门禁拒绝，不创建空批次 |

| 10. 暂停、恢复、回滚 | pause/resume/rollback；分别为 rbr.release.pause、rbr.release.resume、rbr.release.rollback | Release revision CAS；rollback 是新 PackageRelease，含 sourceReleaseId、targetReleaseId；Fleet Assignment 最终收敛 | Desired/Observed/ready、blockingReasons、源/目标 digest、RUNNING/PENDING 影响 | resume 全量重验；重复回滚同幂等返回同对象；目标不兼容或 Assignment drift 阻止完成。外部业务补偿显示独立状态，不宣称已撤销 |

持久化规则：每个命令服务端按 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段建唯一键，其中 actor_kind 为 SEC canonical `human/node/service/runtime`、route 使用规范参数占位。canonical `requestHash` 是载荷指纹，另列存储，不进入唯一键。共享 vectors 未获 SEC/Manager 接受前，canonical bytes 仍标为 OPEN。业务行、ReleaseOperation、Outbox 和 append-only AuditEvent 在一个数据库事务提交；Fleet 下发、签名服务、对象存储等外部调用走 outbox／可恢复 worker，禁止把网络 RPC 放入 SQL 事务。失败的重试读取同一 operation，不重放副作用。

## 17. Canonical 与 digest 关系图、可复算向量

### 17.1 canonical-v1

- 文本为 UTF-8、无 BOM；对象 key 按 Unicode code point 升序；非集合数组保留输入顺序；明确声明为集合的列表按稳定 ID 排序并去重。

- 普通文本不做隐式 Unicode 归一化；Manifest 路径必须已是 NFC，否则拒绝。时间转换为 UTC RFC3339，固定 Z 后缀；数字只允许整数，比例使用 basis points；禁止 NaN、Infinity 和浮点。

- Manifest file path 使用 POSIX 相对路径；拒绝绝对路径、空路径、.、..、反斜杠、NUL、重复规范化路径、大小写折叠冲突和 Unicode NFC 冲突。

- 每个 file 的 objectDigest 是原始字节 SHA-256，不先规范化文件内容。Manifest.files 按规范化 path 排序。

- 每个哈希输出为 sha256: 加小写 64 位 hex。签名输入包含 schemaVersion 和 NUL 分隔符，不能把展示格式直接拼接。

### 17.2 关系图

~~~mermaid

flowchart LR

  RD[RoleDefinition revision + definitionDigest] -->|server freezes exact refs| RP[RolePackage]

  AST[AST closureSnapshot + dependencyDigest] --> RP

  RP -->|canonical schemaVersion + frozenPayload| PD[packageDigest]

  PD -->|compiler + runtime + normalized build inputs| BM[ArtifactManifest]

  FILES[sorted path + raw bytes] -->|per-file objectDigest| BM

  BM -->|manifest without contentDigest| CD[contentDigest]

  DATA[datasetVersionId + datasetVersionDigest + inputSnapshotDigest] --> DD[datasetDigest]

  GATE[gateVersionId + gateContentDigest] --> GD[gateDigest]

  CD --> EB[evaluationBindingDigest]

  DD --> EB

  GD --> EB

  RT[runtimeVersion + baselineDigest] --> EB

  EB --> ER[EvaluationRun]

  ER -->|final artifact only| AP[SEC ApprovalRequest payload]

  CD --> AP

  SC[approvedScope + risk + policy + expiry + nonceHash + IDs] --> PH[payloadHash]

  AP --> PH

  PH --> SIG[ReleaseSignature]

  SIG --> PR[PackageRelease]

  PR -->|approved batches only| RTGT[ReleaseTarget projection]

  RTGT --> ASG[Fleet Assignment Desired / Observed / ready authority]

~~~

### 17.3 计算示例

以下完整值均来自 data-examples.json 的 DESIGN-E0 合成夹具，可用 calculationVectors 的 canonical 输入和原始字节复算；这些引用不证明上游数据或生产签名。

1. RolePackage.packageDigest = SHA256(canonical({schemaVersion: rbr-package-v1, frozenPayload}))，值为 sha256:c81ce7cd428931ad4e49f92ff92cad43639cf632df1503f9823b04423a39ed22。

2. 文件 runtime/entry.js 的原始 UTF-8 字节是 export default {"mode":"demo"}; 后接 LF，size=31，objectDigest=sha256:50b3f58bffaa9dd0c3ecfffc6f17d1dda430e777ae828980984438c140dbdea0。runtime/profile.json 的字节是 {"mode":"demo"} 后接 LF，size=16，objectDigest=sha256:ce1d862b3a74c503fb1610a06f504537ae766583d9f129a06bc7d2f64c7c389a。两段 base64 同时保存在 JSON vectors。

3. 删除 ArtifactManifest.contentDigest 后，排序 canonical manifest 的 SHA-256 为 contentDigest=sha256:5b0e982c72498aa0465a359fd2cc70d414e073fd02f79bb828de84c70692e827。

4. datasetDigest=SHA256(canonical({datasetVersionId,datasetVersionDigest,inputSnapshotDigest}))=sha256:214beeac79b5033202cfd5d3111fc8c92f3e6e0fe23dfcdf0bc7acdaf3038579。

5. gateDigest=SHA256(canonical({gateVersionId,gatePolicyDigest}))=sha256:8f71a457b428d30bd6eaa8eeb7f41f8f646ed5b198ca186ed9d050dfef448ae。

6. evaluationBindingDigest=SHA256(canonical({artifactId,contentDigest,datasetDigest,gateDigest,runtimeVersion,baselineDigest}))=sha256:3a77c2f8648dc232369b4ac3693752b341dd178a88a5b06197dd6096b4f889d6。

7. selectorDigest=SHA256(canonical({tenantId,roleId,rolePackageId,sorted assignmentIds,sorted runtimeTypes}))=sha256:936d04d58d1820bbca8562c99c9fbcf48e61f772f62dbed54c2dffb562aa8ce6。

8. rolloutPolicyDigest=SHA256(canonical(rolloutPolicy without policyDigest))=sha256:ffebe00725bcc89e2855610d83c60448af773030cd5bfb0f3e43209d4230e073。输入包含 onlineGateVersionId/Digest；向量将审批状态保持 pending 且 rollout 数字为 null，它仅展示哈希，不批准任何阈值。

9. payloadHash=SHA256(UTF8(canonical(ApprovalRound.canonicalPayload)))=sha256:08ef4a5380055d945baeb1cfe1f48a235ca04f76ad9e87242f549217ac8a7f7f。payload 内含 schemaVersion、approvalRoundId、secApprovalRequestId、requesterSubjectId、approvedScope、Artifact/Evaluation binding、rolloutPolicyDigest、expiry、nonceHash 和 action；SEC Request.canonicalPayload 必须与 Round 完全相同。该哈希按 validation/common.py 的 DESIGN-E0 canonical JSON（UTF-8、键排序、紧凑分隔符）复算，不添加额外 NUL 前缀。

### 17.4 失效矩阵

| 变化 | 必须失效 | 保持有效 |

|---|---|---|

| RoleDefinition 新 revision | 新冻结包的 packageDigest／后续构建 | 已冻结旧 RolePackage |

| AssetVersion／依赖闭包／知识快照／策略／Runtime 范围变化 | packageDigest、Artifact、Evaluation、Approval | 历史对象只读 |

| compiler、build mapping 或任意 Artifact 文件字节变化 | buildInputDigest、逐文件摘要、contentDigest、评估、审批、签名 | 原不可变 Artifact |

| dataset 版本、内容或 input snapshot 变化 | datasetDigest、EvaluationBinding、Approval | 原 Evaluation 记录但标记不适用 |

| gate 版本／内容变化 | gateDigest、EvaluationBinding、Approval | 原 Evaluation 记录 |

| runtimeVersion 或 baselineDigest 变化 | EvaluationBinding、审批 | 原构建对象 |

| approvedScope 扩大、目标选择器解析结果变化 | payloadHash、Approval、ReleaseSignature；必须新 Release / SEC request | scope 未变的 SEC 旧审计 |

| rolloutPolicy／failure threshold／窗口改变 | rolloutPolicyDigest、payloadHash、审批签名 | 不同 Release 的历史门禁事实 |

| signing key 被撤销 | 新命令禁止签发；既有签名按 SEC／Runtime 信任策略重新验证 | 历史签名记录不可删除 |

| 节点 Desired／Observed 改变 | ready 投影与批次门禁重新计算；不改变 Artifact digest | immutable Artifact、Evaluation 内容 |

| Assignment 变成 stale / unhealthy / incompatible | 当前扩批资格和 ready | 历史 Target attempts |

## 18. SEC 单一审批事实与业务消费

### 18.1 对象权威

RBR ApprovalRound 是业务轮次和 UI 聚合，不拥有独立的 Decision、nonce 或 ActionExecution 真相。关系为 `ApprovalRound.secApprovalRequestId → SEC ApprovalRequest.id` 且 `ApprovalRequest.rbrRoundId → ApprovalRound.id`；`secDecisionIds[] → SEC ApprovalDecision.id`，`secActionExecutionId → SEC ActionExecution.id`。每个键 tenant-scoped foreign key，并要求 Request.resourceRef、releaseId、payloadHash 一致。SEC JSON 使用 `requesterSubjectId/approverSubjectId/executorSubjectId`；RBR 认证展示的 Principal.kind 映射到 SEC `human/node/service/runtime`。授权 Decision 的 SEC `decisionId/effect` 独立于审批决定，RBR 审计 `authzDecisionId=decisionId`，只接受 PERMIT。

### 18.2 SEC 状态映射

| SEC ApprovalRequest 状态 | RBR ApprovalRound 投影 | RBR 允许动作 |

|---|---|---|

| PENDING | PENDING | 撤回或等待；不能 start |

| APPROVED，尚未 consume | APPROVED | 仅一次 consume；签发 payloadHash 对应签名 |

| REJECTED | REJECTED | 终止；新请求需新 Release/round |

| EXPIRED | EXPIRED | 终止；新请求 |

| STALE | STALE | 不消费；重新冻结 scope / payload |

| SUPERSEDED | SUPERSEDED | 不消费；展示替代 round |

| REVOKED 且其他/未知 reason | REVOKED | 失败关闭；展示 SEC reason，不消费 |

| CONSUMED，RBR 尚未核实唯一 receipt | CONSUME_PENDING | 只查询/对账 SEC receipt；禁止重消费 |

| CONSUMED，receipt 与 Release CAS 核实完成 | CONSUMED | 只显示已核实 ActionExecution/business receipt；不能再次执行 |

### 18.3 nonce 原子消费

nonce 消费的权威事务只由 SEC 服务持有：锁定 ApprovalRequest；校验服务端 Principal、职责分离、Action、resourceRef/dataScope、payloadHash、approvedScope、policy digest、有效期和 key 状态；以 SEC 唯一约束消费 nonce，并在同一 SEC 事务写入 ApprovalRequest、ActionExecution 与 SEC outbox。transaction rollback 时 nonce 与 ActionExecution 一起回滚；提交后重复请求返回首个 ActionExecution/receipt，不执行第二个副作用。RBR 只在收到并核实 SEC receipt 后，用自己的事务 CAS 更新 Release、Operation、投影、Audit 和 Outbox。若未来选择共库/同服务事务，必须先由 SEC/RBR owner 明确唯一事务所有者与一致性边界；当前没有选择该拓扑，不能声称跨域原子写。

### 18.4 业务结果核实

SEC ApprovalRequest.status=APPROVED 不是 PackageRelease 已成功发布；只有 SEC ActionExecution.state=SUCCEEDED、reconciliationState 已核实、业务 receipt digest 非空，且 RBR 校验 Release CAS 与同一 payloadHash 后，才显示审批消费完成。Fleet ready 和业务验收仍是后续事实。

## 19. 灰度批次、样本门禁与暂停恢复

### 19.1 目标冻结和批次算法

创建 PackageRelease/batch 时，服务端在 approvedScope 内解析 eligible Assignment 集合；客户端只传 selector，不提供实例枚举作为权威。Schema 不定义独立 `scopeSnapshotDigest`：`approvedScope.selectorDigest` 固定获批选择规则，`candidateSnapshotDigest` 固定每个 ReleaseBatch 对该规则解析出的完整候选快照，不得将两者简称或混用。候选集按 SHA-256(packageReleaseId || NUL || assignmentId) 升序得到确定序列，`candidateSnapshotDigest` 对 packageReleaseId、approvedScope.selectorDigest 和排序后的 `{assignmentId, assignmentRevision, capabilityDigest, dependencyDigest, runtimeType}` 数组 canonical 后计算。若有 N 个候选目标，审批策略给定严格递增累计 basis points B1...Bk（B0=0、Bk=10000），第 i 个创建批次的目标数为 `ceil(N × Bi / 10000) − ceil(N × B(i−1) / 10000)`；零目标阶段只保留在已批准策略，不创建空批次。持久化 `batchNo` 从 1 连续编号，累计目标比例写 `cumulativeTargetBps`。创建批次时锁 PackageRelease 并校验 expectedRevision；活动批次从 ReleaseBatch 状态派生，唯一键为 `(tenantId, packageReleaseId, batchNo)` 且只允许一个活动批次；两个 advance 请求只有一个能创建下一批。

### 19.2 样本和策略守卫

启动前策略必须有 Human 核准的 cumulativeStagesBps、minSampleSize、observationWindowSeconds、maxFailureCount 或 failureRateThresholdBps。重试分类、失败率分母/attempt 去重、每实例并发限制和在线门禁公式由版本化 online Gate 内容定义，其 versionId/digest 包含在 `rolloutPolicyDigest`，每个 ReleaseBatch 再复制并校验相同值。任一必需阈值 null、阶段列表空、冲突或 payloadHash 与当前策略摘要不一致则 DENY。数值尚未由 Human 决定，当前推荐默认是 fail-closed，而非填写“常用值”。

下一批守卫必须同时成立：当前批所有强制 Assignment.ready 为 true；Fleet Observed 与 Desired digest 一致且时间新鲜；在线样本达到 minSampleSize；观察窗完整；按去重 runId/targetId 计算的失败计数和比例低于已核准阈值；在线 EvaluationRun `status=COMPLETED && gateDecision=PASSED && applicability=CURRENT`、binding 与同 Release contentDigest、candidateSnapshotDigest、onlineGateDigest 和窗口匹配；审批、签名、策略均有效；无 drift、revocation 或 blocker。守卫与下批 ReleaseBatch 和 Outbox 写入原子化，过期锁或 worker 重启不得绕过守卫。

失败率定义须由 Human 选择分母、去重与重试计数方式；推荐以窗口内终态 Evaluation sample 为分母，每次 target attempt 仅取最终归类结果，失败百分比向上取整为 basis points。门槛等于阈值时是否暂停应统一为达到阈值即阻断。若观察窗仍开放且 sampleCount < minSampleSize，持久化 `ReleaseBatch.status=EVALUATING`、`onlineDecision=PENDING`，UI 从 sampleCount/minSampleSize/window 推导 `WAITING_FOR_SAMPLE` 展示态；advance 返回 `409 SAMPLE_INSUFFICIENT` 且不创建下一批。若观察窗结束仍不足，持久化 `ReleaseBatch.status=BLOCKED`、`onlineDecision=INSUFFICIENT_EVIDENCE`、`PackageRelease.blockingReasons` 加入 `SAMPLE_INSUFFICIENT`；若采样源不可用则 Release=PAUSED 并记录 `SAMPLE_SOURCE_UNAVAILABLE`。`WAITING_FOR_SAMPLE` 不属于 ReleaseBatch.status。

### 19.3 部分失败、恢复和下一批阻断

部分目标已成功、部分失败：Release=PAUSED，当前 ReleaseBatch.status=BLOCKED、onlineDecision=FAILED；成功/失败集合从各 ReleaseTarget 的 Fleet receipt 推导，成功 target 保留原 receipt，失败 target 保存 attempt/errorCode/retryable；未创建下一批。修复后仅对失败目标创建同一批的新 Attempt，并用相同目标与 Artifact digest；不能重置已成功目标或扩大范围。新尝试成功后重新开启完整观察窗和在线 Gate，至少收集一次新鲜样本后才可能推进。运维手工置 ready、跳过失败目标或把部分成功写成 ACTIVE 均非法。

暂停期间不下发新的 Desired；已发 Desired 依已核准暂停策略撤回或保持但 acceptNewTasks=false。RUNNING TaskRun 保持原 pinnedArtifactId/version；旧 PENDING 在派发点重新检查 Assignment，digest/epoch 不匹配则 FAILED_CLOSED；恢复重新校验 SEC approval 尚有效、签名 key、evaluation applicability、目标兼容、Fleet lease、最新 Desired/Observed、健康、drift、风险策略和在线窗口。任何未满足项仍 PAUSED。

### 19.4 Human 决策卡

| 决策 | 安全推荐 | 当前状态 | 决策影响 |

|---|---|---|---|

| cumulativeStagesBps 与首批最小规模 | 先小范围、严格递增、末批 10000；具体数值由业务 Owner 基于目标规模确定 | 待 Human 决定；字段 null | 未确定不可 start |

| minSampleSize | 至少达到统计稳定性要求；分产品分风险核定 | 待 Human 决定；字段 null | 未达到不扩量 |

| observationWindowSeconds | 覆盖典型任务周期并含最小新鲜样本 | 待 Human 决定；字段 null | 窗口未结束不扩量 |

| 最大失败数／failureRateThresholdBps | 高风险岗位建议保守阈值；明确分母和等于边界行为 | 待 Human 决定；字段 null | 空值 fail-closed |

| 瞬时失败与重试 | 明确可重试码、最大 attempts、退避；未知错误视作阻断 | 待 Human 决定 | 未核准不可自动重试 |

| 紧急暂停／紧急回滚审批 | 决定是否双人、时限、事后补审和可用主体 | 待 Human 决定 | 默认正常审批路径；不能假设 break-glass |

| PAUSED 时 Desired 行为与旧 PENDING | 保持 Desired 并拒绝新任务，或撤回 Desired；旧 PENDING 统一派发点 fail-closed | 待 Human／Runtime 决定 | 未决采用拒绝新任务和不跳版本 |

| 外部业务补偿 | 按每种业务副作用由系统 Owner 定义可补偿性和证据 | 待业务 Owner 决定 | 回滚仅切配置，不宣称撤销外部写入 |

## 20. 回滚血缘、兼容性和 Assignment 收敛

### 20.1 新 Release 血缘与兼容性

rollback 必须新建 PackageRelease，releaseKind=ROLLBACK，显式 sourceReleaseId（被回滚的当前/失败 Release）和 targetReleaseId（目标历史 Release）；新 Release 有新 scope、评估适用性检查、审批 payloadHash、审批 Round/SEC IDs、signature、batch 和独立审计。不得把原 Release.status 改回 ACTIVE 或复用其 Approval。

服务端在批准前检查 target Artifact 不撤销、签名 key 当前可信、完整 Manifest digest 可复算、target evaluation 仍适用于目标 Runtime / dataset / gate 策略、全部目标 OS/Agent/Runtime/asset 能力兼容、approvedScope 不超过原授权和目标资格；任一失败拒绝创建或审批 rollback。目标选择和资格快照纳入新 payloadHash。

### 20.2 重复请求与活动回滚唯一性

重复操作在相同六段幂等键 `(tenant, actor_kind, actor_id, method, route_template, key)` 且 requestHash 相同的情况下返回同一 rollback Release。相同键不同 hash 为 409；不同键指向同一个 source,target,scope 且已有未终结回滚时，以唯一 active pair constraint 返回 409 ROLLBACK_ALREADY_ACTIVE，不能创建竞争版本。已完成回滚后，如再次回滚需新的显式请求和审批，不伪装成第一次重试。

### 20.3 Assignment 收敛

每个 Assignment 的 Desired 与 Observed 版本、artifactId 和 contentDigest 单独展示。只有 Fleet权威 Assignment 对目标 digest 收敛、ready=true、required target set 完整且健康新鲜时，rollback Release 才可能 ACTIVE，source 才可能 SUPERSEDED。任一不收敛时 rollback Release=PAUSED，source Release 保持 PAUSED 并追加 ROLLBACK_PENDING blocker，不能提前重新接单。重复回执按 Assignment epoch/sequence 去重；旧 epoch 回执不能覆盖较新 Desired。控制面重启从 DB Desired、Outbox 和最新 Observed 重建，不把旧 RUNNING/PENDING 混成当前状态。

### 20.4 TaskRun 与外部补偿边界

TaskRun 边界：

- 已 RUNNING 的任务固定 taskRunId、artifactId、contentDigest、releaseId 和 Runtime；继续使用原版本直到自身终态，rollback 不强杀或改写。

- 旧 PENDING 任务在唯一派发检查点比较 Assignment generation、Desired/Observed digest、ready、acceptNewTasks；不匹配转 FAILED_CLOSED / RELEASE_CHANGED，并保持原历史版本引用。

- 新任务只从已 ready 且接受新任务的 Assignment 创建，并记录当前 Release/Artifact digest。

- 通过外部 API、邮件、工单、付款等已产生业务结果不由配置 rollback 自动逆转。页面需明确显示 externalCompensationStatus=NOT_REQUESTED / REQUIRED / UNKNOWN / COMPLETED，链接独立业务补偿流程和审计 ID。

建议后续实现的唯一键、外键和事务约束见 data-structures.md §6.1；本设计不授权直接改 Migration 或生产服务。

## REBASE-001-003 注记（2026-12-04）

> 只追加。正文里「`resolveRoleClosure` 尚非当前接口」一类句子保留。

HEAD `1824527` 上该函数与 `POST /api/v1/asset-versions/batch-consume-check` 已经存在。002 调用这一入口。闭包解析不代替 SEC PEP。审批对象以 003 schema 为单份定义，本包字段是投影。SEC 文件是 `sec-approvals.ts`，不是 `approvals.ts`。本节不批准实施。2026-11-17 冻结范围仍不含 Dev 4 P0。

