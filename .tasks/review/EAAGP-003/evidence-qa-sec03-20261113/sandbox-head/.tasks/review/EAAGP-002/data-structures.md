
# EAAGP-002 字段级数据契约与 digest 关系

本文件是对象字段、关联键和摘要引用的索引；`data-contracts.schema.json` 是 DESIGN-E0 JSON 形状校验的字段名／类型权威，`data-examples.json` 是可复算 fixture。跨对象业务不变量见 [架构设计包](./architecture-design-package.md) §4、§16～20；状态写入和并发见 [发布状态机](./release-state-machine.md) §12。字段从设计提议到实现前仍需 Manager 与领域负责人确认，不代表已创建数据库表或 API。

## 1. 对象关系与 digest 有向图

```mermaid
flowchart LR
  RD[RoleDefinition revision] -->|freeze exact assets + closure| RP[RolePackage / packageDigest]
  RP -->|fixed build input| BM[BuildJob / buildInputDigest]
  BM -->|files raw bytes| FM[ArtifactManifest / per-file objectDigest]
  FM -->|all manifest fields| CA[Artifact contentDigest]
  CA --> EV[EvaluationRun]
  DS[Dataset version + input snapshot] --> EV
  GT[Gate policy] --> EV
  RT[Runtime version] --> EV
  EV -->|evaluationBindingDigest| PR[PackageRelease]
  SC[approvedScope + rolloutPolicy + risk + policy + expiry + nonce] --> AP[payloadHash]
  PR --> AR[ApprovalRound projection]
  AP --> AR
  AR --> SEC[SEC ApprovalRequest / Decision / ActionExecution]
  SEC --> SIG[ReleaseSignature]
  PR --> BA[ReleaseBatch]
  BA --> TAR[ReleaseTarget projection]
  TAR --> ASG[Fleet Assignment Desired / Observed]
```

所有引用必须同 tenant，且指向精确对象版本；未决 Human 策略字段保持 null，不能由页面默认值或实现人员补值。JSON optional fields、null 与缺省字段是不同输入，若参与 canonical payload 必须按 Schema 原样编码。

## 2. 主线对象字段合同

### 2.1 RoleDefinition

Schema `roleDefinition`；`(tenantId, roleKey)` 租户内唯一，`revision` 从 1 单调递增。PUT 以 `If-Match`/expected revision 做 CAS；身份和审计时间由服务端生成。

| 字段 | 含义与校验 |
|---|---|
| id, tenantId, roleKey, revision | 稳定主键、租户、业务唯一键、并发版本；revision 不可由客户端回退 |
| name, description, responsibility | UI 展示名、说明、职责范围；不用于授权判断 |
| ownerPrincipalId | 服务端识别的负责人 Principal ID；不得接收客户端身份对象代替 |
| inputSchemaRef, outputSchemaRef | 已版本化且有 digest 的输入／输出 Schema 引用 |
| assetRequirements[] | kind、用途、必需性及版本约束；选择时解析为固定 AssetVersion，拒绝 latest 浮动引用 |
| orchestration | 步骤与依赖顺序；引用的工具/资产必须在授权闭包中 |
| permissionPolicyRef | SEC 管理的策略引用和版本；RoleDefinition 不复制 PEP Decision |
| contextPolicy, modelPolicy | 上下文来源／留存边界与模型路由／版本约束 |
| quotaPolicy, evaluationPolicy, acceptancePolicy | 配额、所需 Gate 类型与发布验收门槛；发布时解析版本并绑定 digest |
| status | DRAFT／ACTIVE／ARCHIVED；归档阻止新生产冻结，不删除历史包 |
| createdAt, createdBy, updatedAt, updatedBy | 服务端时间及 Principal 审计引用 |

编辑只创建新 revision。冻结与编辑竞争时，只能得到某一完整 revision 快照或 REVISION_CONFLICT；旧 RolePackage 不随 RoleDefinition 更新。

Schema 嵌套字段精确定义：`responsibility={summary, allowedActivities[], prohibitedActivities[]}`；`inputSchemaRef`/`outputSchemaRef={assetVersionId, contentDigest}`；`assetRequirements[]` 项为 `{requirementKey, assetVersionId, usageType, required, sequence}`；`orchestration={dslVersion, steps[{stepId, kind, configDigest, dependsOn[]}], failurePolicy}`；`permissionPolicyRef={policyVersionId, policyDigest, allowedActions[], dataScopes[]}`；`contextPolicy={knowledgeSnapshotIds[], allowedSegments[], maxContextTokens, freshnessSeconds}`；`modelPolicy={routeVersion, providerAssetVersionIds[], parameterDigest, secretRefs[]}`；`quotaPolicy={concurrencyCap, dailyRunCap, maxTokensPerRun, maxCostMicrosPerRun}`；`evaluationPolicy={datasetVersionId, datasetDigest, gateVersionId, gateDigest, requiredEvaluationTypes[]}`；`acceptancePolicy={criteria[], requiredEvidenceLevels[]}`。主体快照为 `{kind, subjectId}`，客户端提交的主体值在写入时忽略并由服务端重建。

### 2.2 RolePackage 与精确依赖闭包

Schema `rolePackage` 的顶层字段：

| 字段 | 含义与约束 |
|---|---|
| id, tenantId, roleId | 不可变 Package 身份及所属租户／定义 |
| roleDefinitionRevision, versionLabel | 冻结的源 revision 与人类可读版本名 |
| frozenPayload | Schema 定义的 canonical 快照：RoleDefinition revision digest、精确 AssetVersion IDs/digests、Knowledge snapshots、policy/runtime/evaluation/quota/acceptance 摘要及 closureSnapshot；定义原文由 revision/digest 指回不可变快照库；不接收 UI 的闭包结论 |
| packageDigest | 对 schemaVersion + frozenPayload 按 §3.1 计算；冻结后不可更新 |
| frozen | 只能由服务端从 freeze 动作产生；生产 Package 必须为 true |
| createdAt, createdBy | 服务端冻结时间和 Principal |

冻结所需的 RBR 依赖闭包消费视图包括精确根/传递 AssetVersion、Knowledge snapshots、兼容结果、ACL 决策、closure schema/version、解析时间与摘要。**当前 AST 权威 `DependencyClosure` 只有** `ownerVersionId`、`closureDigest`、`nodes`、`edges`、`algorithmVersion`、`partial`、`truncated`；这些字段以外的值不是现有 AST 响应，RBR 不合成或推断。

| AST 当前字段 | RBR 消费映射 | 当前状态／冻结守卫 |
|---|---|---|
| `ownerVersionId` | 候选映射到闭包根 `assetVersionId` | 需确认 owner 与根节点语义一致；不一致则阻断 |
| `closureDigest` | 候选映射到 `dependencyDigest` | 需 AST/RBR 接受同一算法和 canonical 规则后才能视为等价 |
| `nodes`, `edges`, `algorithmVersion`, `partial`, `truncated` | 原样留存为闭包证据并检查完整性 | `partial=true` 或 `truncated=true` 必须拒绝冻结 |
| `closureSnapshotId`, `closureSchemaVersion`, `resolvedAt`, `knowledgeSnapshots`, `compatibilityResults`, `aclDecisions` | RBR 冻结所需的额外来源字段 | 当前 AST 契约未提供；须 AST 扩展或提供经接受的权威关联响应，缺失即阻断冻结，不得造值 |

Schema 中 `dependencyClosureSnapshotId` 和 `dependencyDigest` 是 RBR 预期消费合同，不代表 AST 已实现这些字段。`data-examples.json` 的 `dcs_demo_001` 仅为 DESIGN-E0 合成 fixture，不能作为 AST 接口或生产快照 ID 证据。闭包不完整、越权、浮动版本或任何 digest 变化都拒绝创建 Package。

Schema `frozenPayload` 的嵌套字段为：`canonicalSchemaVersion`、`definitionSnapshotDigest`、`assets[{assetVersionId, contentDigest, usageType, sequence}]`、`knowledgeSnapshots[{snapshotId, contentDigest, aclDigest}]`、`policies[{policyVersionId, policyDigest}]`、`runtimeScope={runtimeType, allowedRuntimeVersions[], capabilityDigest}`、`quotaPolicyDigest`、`evaluationPolicy={datasetVersionId, datasetDigest, gateVersionId, gateDigest, requiredEvaluationTypes[]}`、`acceptancePolicyDigest`、`dependencyClosureSnapshotId`、`dependencyDigest`。`definitionSnapshotDigest` 必须能从 RoleDefinition 历史快照库解析回被冻结 revision；无法读取或 digest 不符则拒绝冻结。

### 2.3 ArtifactManifest 与逐文件内容

Schema `artifactManifest` 的顶层必填字段与职责如下；Manifest 本身必须完整 canonical 化后才得到 contentDigest。

| 字段 | 含义与校验 |
|---|---|
| schemaVersion, artifactId, tenantId | Manifest 版本、不可变 Artifact 身份、租户 |
| rolePackageId, rolePackageDigest | 固定输入 Package 及摘要 |
| buildInputDigest | RolePackage、闭包、Compiler/runtime/兼容矩阵及显式构建选项的规范化输入摘要 |
| compilerVersion, runtimeVersion | 实际固定工具链版本 |
| compatibilityMatrixVersion, compatibilityMatrixDigest | 构建时采用的兼容表版本及内容摘要 |
| dependencyDigest, normalizationRulesVersion | 精确 AST 闭包摘要和路径/文件归一化规则版本 |
| entrypoint | Manifest 中存在且 digest 校验通过的入口文件 |
| files[] | `{path, objectDigest, size, mediaType}`，每个对象按原始下载字节重算 SHA-256；path 为唯一、NFC、相对 POSIX 路径且排序固定 |
| contentDigest | 对移除该字段后的完整 Manifest canonical bytes 做 SHA-256；包含全部文件摘要及元数据 |

objectRef/存储地址是非语义传输定位信息时可放在 Artifact 外部索引；任何纳入签名或内容身份的字段必须明确进入 Manifest Schema，否则不得在 UI 声称被 contentDigest 覆盖。BuildArtifact 的 artifactId、buildJobId、manifestRef 与 manifestDigest 还需在 API 响应交叉核对。

### 2.4 EvaluationRun 最终评估绑定

Schema `evaluationRun` 固定评估对象、所有版本化输入和当前适用性：

| 字段 | 含义与校验 |
|---|---|
| id, tenantId, artifactId, contentDigest | 本次运行与最终不可变 Artifact；Artifact 与摘要必须匹配 |
| datasetVersionId, datasetVersionDigest, inputSnapshotDigest, datasetDigest | 原始 Dataset 版本、内容、输入快照及聚合 dataset 摘要 |
| gateVersionId, gatePolicyDigest, gateDigest | Gate 版本、策略内容和实际门禁定义摘要 |
| runtimeVersion | 运行环境精确版本 |
| baselineArtifactId, baselineDigest | 对照 Artifact；无基线时按 Schema 的 null 编码 |
| evaluationBindingDigest | 绑定 Artifact+Dataset+Gate+Runtime+baseline+输入快照，不包括运行时间和结果指标 |
| evaluationType, status, gateDecision | 评估种类 technical/quality/security；QUEUED/RUNNING/COMPLETED/FAILED/CANCELLED；PASSED/FAILED/INSUFFICIENT_EVIDENCE/NOT_EVALUATED |
| applicability, staleReasons | 查询时 CURRENT/STALE/UNRESOLVED 和结构化失效原因；不可把旧 Run 改写成新的适用结论 |
| evidenceLevel | 证据等级，参考场景固定 DESIGN-E0 |
| startedAt, completedAt | 服务端记录的执行时间；未结束时 completedAt 为 null |

审批只可绑定 `status=COMPLETED`、门禁通过、`applicability=CURRENT` 的 EvaluationRun。对输入 digest 相同但新跑出的 Evaluation 仍是新的运行身份，不自动沿用旧结果。

### 2.5 ReleaseWorkflow、PackageRelease 与灰度策略

`releaseWorkflow` Schema 字段：id、tenantId、rolePackageId、rolePackageDigest、status、buildJobId、artifactId、contentDigest、evaluationRunIds、packageReleaseId、revision、lastErrorCode。Workflow 管准备流程；revision CAS 更新状态和当前 attempt 引用，不改变 frozen Package/Artifact。

Schema `packageRelease` 的固定内容与可变状态分开：

| 字段 | 含义与约束 |
|---|---|
| id, tenantId, workflowId | Release 身份和创建来源 |
| rolePackageId, rolePackageDigest; artifactId, contentDigest; evaluationRunId, evaluationBindingDigest | 不可变构建和最终评估血缘 |
| approvedScope | 签名范围快照，字段见 §2.6，选择器 digest 固定 |
| rolloutPolicy | 下表的完整策略快照；未获 Human 决策值为 null 并阻止批准/扩量 |
| riskSummaryDigest, approvalPolicyVersion | 风险摘要及 SEC 审批政策版本 |
| status, pausedFrom, blockingReasons, revision | Release 状态、暂停恢复点、结构化阻断原因、CAS 修订号 |
| activeApprovalRoundId, signatureId | 当前审批投影和签名引用 |
| operationKind, rollbackOfReleaseId, targetReleaseId | NORMAL/ROLLBACK；回滚 Release 必须保存被撤下 source 和恢复目标的 ID |

`rolloutPolicy`：policyVersion、policyDigest、onlineGateVersionId、onlineGateDigest、humanDecisionStatus、cumulativeStagesBps、minSampleSize、observationWindowSeconds、maxFailureCount、failureRateThresholdBps、failClosedByDefault。online Gate 身份和内容摘要进入 rolloutPolicyDigest 与审批 payload；示例 gate 是 DESIGN-E0 fixture，阈值仍待 Human 决定。目标规模算法见架构 §19.1。

### 2.6 ApprovalRound、SEC 审批对象与 approvedScope

Schema `approvalRound` 是 RBR 展示/关联记录，字段以此表为准；SEC request/decision/execution 是唯一审批权威。

| ApprovalRound 字段 | 含义 |
|---|---|
| id, tenantId, packageReleaseId, roundNo | 本地轮次身份、所属 Release、递增轮次；唯一键 `(tenantId, packageReleaseId, roundNo)` |
| secApprovalRequestId | 唯一 SEC ApprovalRequest 关联 ID |
| secDecisionIds[] | SEC ApprovalDecision.id 投影，不保存 RBR 自造审批决定；授权 Decision.decisionId 单独进入授权审计 |
| secActionExecutionId | SEC ActionExecution ID；receipt 未核实时为 null |
| canonicalPayload | 传给 SEC 的完整审批 payload 副本；不可修改且与 SEC canonicalPayload 字节一致 |
| payloadHash, nonceHash | payload 及一次性随机 nonce 的 SHA-256；nonce 明文不落库 |
| status | PENDING／APPROVED／REJECTED／STALE／SUPERSEDED／EXPIRED／REVOKED／CONSUME_PENDING／CONSUMED；状态映射见架构 §18.2 |
| expiresAt, createdAt, createdBy | 请求有效期、服务端创建时间和 Principal |

`approvedScope` 必填字段：tenantId、roleId、rolePackageId、assignmentIds[]、runtimeTypes[]、allowedActions[]、maxAssignmentCount、selectorDigest。数组按 canonical 规则排序去重；`selectorDigest=SHA-256(canonical(selector 输入))`。用户扩大目标/动作/数量必须创建新 payload、SEC request 和 Release。

SEC schema 投影：

| 对象 | 权威字段 | 一致性条件 |
|---|---|---|
| SEC `ApprovalRequest` | SEC schema 的 `schemaVersion/id/kind/tenantId/requesterSubjectId/action/resourceRef/canonicalPayload/payloadHash/dataScope/environment/risk/policyVersion/policyDigest/requiredDecisionRule/nonceHash/status/round/rbrRoundId/createdAt/expiresAt/consumedAt/actionExecutionId/revision` | RBR `ApprovalRound.secApprovalRequestId=id`、`rbrRoundId=ApprovalRound.id`；`resourceRef` 指向同 tenant 的 PackageRelease；Round 与 SEC `canonicalPayload`、`payloadHash`、`nonceHash` 一致 |
| SEC `ApprovalDecision` | SEC schema 的 `schemaVersion/id/approvalId/round/approverSubjectId/decision/reason/decidedAt/authnStrength/payloadHash/policyDigest` | `approvalId=ApprovalRequest.id`；RBR `secDecisionIds[]` 投影其 `id`；Decision payload/policy digest 与 Request 一致；职责分离由 SEC PEP 核验 |
| SEC 授权 `Decision` | SEC `decisionId/effect/reasonCode/policyVersion/policyDigest/evaluatedAt/resourceDigest/requestHash/cacheKey/cacheExpiresAt/obligations` | `decisionId` 进入 RBR 操作审计的 `authzDecisionId` 关联字段；只有 `effect=PERMIT` 可继续；它不是 ApprovalDecision，也不进入 `secDecisionIds[]` |
| SEC `ActionExecution` | SEC schema 的 `schemaVersion/id/approvalId/tenantId/action/nonceHash/payloadHash/requestHash/executorSubjectId/connector/businessReceiptRef/businessReceiptDigest/state/acceptedAt/startedAt/finishedAt/resultDigest/errorCode/reconciliationState` | `approvalId=ApprovalRequest.id`；SEC 原子消费 nonce 并创建唯一执行；RBR 以 ID、payloadHash 和业务 receipt 核实结果，不复制为第二套执行事实 |
| ReleaseSignature | id、tenantId、packageReleaseId、approvalRoundId、payloadHash、algorithm、keyId、signatureRef、signedAt、trustStatus | 必须签同一 payloadHash；UNKNOWN trust 不可视作已验签 |

`approvalPayload` 的具体完整字段以 Schema 为准：schemaVersion、tenantId、releaseId、approvalRoundId、secApprovalRequestId、requesterSubjectId、nonceHash、rolePackageId/digest、artifactId/contentDigest、evaluationRunId/evaluationBindingDigest、datasetDigest、gateDigest、runtimeVersion、approvedScope、rolloutPolicyDigest、riskSummaryDigest、approvalPolicyVersion、expiresAt、action。SEC 外层请求人与 payload 主体均使用 `requesterSubjectId`；SEC `ApprovalDecision` 使用 `approverSubjectId`；SEC `ActionExecution` 使用 `executorSubjectId`。RBR 展示层可使用 Principal 术语，但跨域 JSON 必须按对应 SEC Schema 字段写出完整属性名，不以泛称 `subjectId` 代替。

### 2.7 ReleaseBatch、ReleaseTarget 与 Assignment

Schema `releaseBatch` 字段：id、tenantId、packageReleaseId、batchNo、algorithmVersion、onlineGateVersionId、onlineGateDigest、candidateAssignmentIds、candidateSnapshotDigest、targetAssignmentIds、plannedTargetCount、cumulativeTargetBps、rolloutPolicyDigest、minSampleSize、observationWindowSeconds、maxFailureCount、sampleCount、onlineDecision、policyDecisionStatus、status、revision。batchNo 从 1 连续编号；candidateAssignmentIds 是资格筛选后的全集快照，targetAssignmentIds 是按累计 bps 从中确定的本批子集，plannedTargetCount 必须等于子集长度。candidateSnapshotDigest 绑定 packageReleaseId、approvedScope.selectorDigest 和逐 Assignment 的 revision/capabilityDigest/dependencyDigest/runtimeType；批次开始后快照不可变，扩批使用新 batchNo 和当前 revision CAS。

Schema `releaseTarget` 字段：id、tenantId、packageReleaseId、batchId、assignmentId、runtimeInstanceId、desiredReleaseId、desiredArtifactId、desiredDigest、observedReleaseId、observedArtifactId、observedDigest、observedState、assignmentReady、sourceAssignmentRevision、readyReasonCodes、observedAt、lastErrorCode、revision。它是 Fleet Assignment 回执的控制面投影，不能自行写 ready。

Schema `assignment` 字段：id、tenantId、roleId、runtimeInstanceId、desiredReleaseId、desiredArtifactId、desiredDigest、desiredAcceptNewTasks、observedReleaseId、observedArtifactId、observedDigest、observedState、observedAcceptNewTasks、ready、readinessReasonCodes、capabilityDigest、dependencyDigest、heartbeatObservedAt、revision、updatedAt。Desired 由 Fleet 控制面写；Observed 来自受信 Runtime receipt；ready 按当前 Release digest、Runtime 能力/依赖和心跳新鲜度计算。旧 TaskRun 保留创建时 pin 的 Artifact/runtime；新 TaskRun 只在 Assignment ready 且满足 approvedScope 时调度。

### 2.8 跨对象关联及写入责任

| 来源 | 外键／摘要目标 | 写入权威 |
|---|---|---|
| RolePackage | tenantId+roleId+roleDefinitionRevision；精确资产 closureSnapshotId/dependencyDigest | RBR 创建；AST 对闭包和授权作权威解析 |
| ArtifactManifest | tenantId+rolePackageId/packageDigest；buildInputDigest；逐文件 objectDigest | Build service 创建后不可变 |
| EvaluationRun | tenantId+artifactId/contentDigest；datasetDigest/gateDigest/runtimeVersion；bindingDigest | EVA/评估服务创建；RBR 只读取并计算适用性 |
| PackageRelease | workflowId、RolePackage、最终 Artifact、EvaluationRun 和 bindingDigest | RBR 创建，引用对象必须全部匹配 |
| ApprovalRound | packageReleaseId ↔ SEC request/Decision/ActionExecution IDs；统一 payloadHash | SEC 写审批事实，RBR 写投影/关联 |
| ReleaseBatch/Target | PackageRelease ↔ Assignment Desired/Observed generation | RBR 编排批次；Fleet 写 Assignment 与运行时回执 |
| TaskRun | releaseId/artifactId/runtimeVersion 固定引用 | RUN 调度，RBR 不改写既有执行版本 |

## 3. Canonical 与 digest 关系、示例及失效矩阵

### 3.1 计算顺序

1. canonical-v1 对象 UTF-8 编码、无 BOM、键按 Unicode code point 排序；数组只按本契约声明的键排序，其他数组保持顺序。Manifest path 必须是 NFC 相对 POSIX 路径；非法 UTF-8、绝对路径、`..`、别名冲突拒绝。时间、数值和 null/缺省编码规则见架构 §17.1。
2. 每个文件 `objectDigest = SHA-256(raw file bytes)`；文件 digest 不对 base64 文本、换行转换或 UI 显示值计算。
3. `packageDigest = SHA-256(canonical({schemaVersion, frozenPayload}))`。修改 frozenPayload 中任一业务字段或精确依赖时产生新摘要。
4. `contentDigest = SHA-256(canonical(ArtifactManifest without contentDigest))`；Manifest 文件条目包含逐文件 objectDigest 和 size。
5. `datasetDigest`、离线 `gateDigest` 和在线 Gate 的 `onlineGateDigest` 分别对版本化输入 canonical 后计算；`evaluationBindingDigest` 绑定 contentDigest、datasetDigest、离线 gateDigest、runtimeVersion、baseline 和 inputSnapshotDigest。
6. `selectorDigest = SHA-256(canonical(selector))`；`rolloutPolicyDigest = SHA-256(canonical(rolloutPolicy without policyDigest))`，输入包含 onlineGateVersionId 与 onlineGateDigest。approvedScope 字段被完整放入 payload；selectorDigest 使目标选择规则可独立复算。
7. `payloadHash = SHA-256(UTF8(schemaVersion + NUL) || canonical(approvalPayload))`；Round、SEC Request、Decision、ActionExecution 和签名所引用的 payloadHash 必须逐字节一致。

### 3.2 可复算 fixture

`data-examples.json.calculationVectors.fileBytesBase64` 解码后得到两个原始文件；逐字节 SHA-256 分别为 `sha256:50b3f58b…40dbdea0` 和 `sha256:ce1d862b…4c7c389a`。其余示例摘要为：packageDigest `sha256:c81ce7cd…a39ed22`；contentDigest `sha256:5b0e982c…0692e827`；datasetDigest `sha256:214beeac…f3038579`；gateDigest `sha256:8f71a457…dfef448ae`；evaluationBindingDigest `sha256:3a77c2f8…b4f889d6`；selectorDigest `sha256:936d04d5…62aa8ce6`；rolloutPolicyDigest `sha256:ffebe007…d4230e073`；payloadHash `sha256:763407a5…39a964aee`。省略号只用于阅读；完整值、输入 JSON、payload 和 base64 原文都在 fixture 中。可按 §3.1 步骤顺序独立复算，不以 fixture 签名/上游 Asset、Dataset 或 Gate digest 代替真实验证。

### 3.3 Digest 失效矩阵

| 改变 | 必须重算／失效 | 可保留 |
|---|---|---|
| RoleDefinition 内容、revision、精确资产版本或 closure | packageDigest、BuildJob 输入及其 Artifact/Evaluation/审批 | 旧 Package 与历史评估只作为旧版本留存 |
| 任一产物原始字节、Manifest 元数据或路径排序 | 文件 objectDigest、contentDigest、Evaluation binding、Approval payload | 旧不可变 Artifact |
| dataset/input snapshot/gate/runtime/baseline | 相应 dataset/gate 摘要、evaluationBindingDigest；旧 Evaluation applicability=STALE | Artifact contentDigest |
| approvedScope、selector 解析结果、动作、滚动策略、风险、审批策略或 expiry | selector/policy digest（适用时）、payloadHash；新 ApprovalRound/SEC Request/签名 | 同 Release 中未变的 Artifact/Evaluation；旧审批仅作审计 |
| nonce 或 SEC request ID 改变 | canonicalPayload/payloadHash 和 SEC 关联；需新 Round/Request | Package/Artifact/Evaluation |
| Assignment capability、dependency、Desired/Observed 或 heartbeat | 目标资格、ready 与批次 Gate；按政策阻断下一批 | Artifact/Evaluation 和已签范围，不扩大范围 |
| signing key trust 被撤销 | 信任评估和后续执行资格 | 历史签名记录，不删除历史证据 |

## 4. 校验、SEC/Fleet 事务与可复算向量的补充约束

本节修正早先概述中可能被误读为跨数据库原子事务的表述。若 SEC 与 RBR 共用同一个 PostgreSQL transaction boundary，则 request lock、nonce 唯一消费、ActionExecution、RBR Release CAS、Operation、Outbox 和 Audit 可同一事务提交。若它们是独立服务或数据库，SEC 只原子写 SEC request/Decision/ActionExecution/outbox；RBR 等待并校验唯一 SEC receipt，再在自己的数据库原子更新 Release/Operation/Outbox/Audit。两种拓扑均不能把网络调用放在 SQL transaction 内，也不能在 receipt 未知时再次消费 nonce。

ApprovalRequest 创建与 ActionExecution 消费是两个操作：申请阶段只写 canonical payload、payloadHash、nonceHash、scope、expiry、SEC request ID 和状态 PENDING；审批阶段写 Decision；执行阶段锁定 request 并原子消费 nonce。ApprovalRound 显示三者 ID，不复制 SEC Decision 原文作为权威。consumed 只说明该 approval action 的一次消费已被确认，不证明 Assignment ready 或业务外部副作用已完成。

canonical-v1 的普通字符串不做隐式 Unicode NFC 变换；非法 UTF-8 拒绝，Manifest path 必须已是 NFC，其他非 NFC 内容按字节参与哈希。Object keys 依 Unicode code point 排序；数组按字段约定排序，其他保序。时间、数字、路径规则见 architecture-design-package.md §17.1。本段补充 §3.1 的交易/摘要边界，不改变其规则。

data-examples.json 中的完整 DESIGN-E0 输入和摘要可用以下顺序复算：

1. Decode calculationVectors.fileBytesBase64；分别对原始字节做 SHA-256，必须与 ArtifactManifest.files[].objectDigest 和 size 相同。
2. 对 RolePackage 做 canonical({schemaVersion: rbr-package-v1, frozenPayload})；输出 packageDigest。
3. 对完整 ArtifactManifest 移除 contentDigest，再按 canonical-v1 做 SHA-256；输出 contentDigest。
4. 以 datasetDigestInput、gateDigestInput、evaluationBindingInput 分别计算三个摘要。
5. 计算 selectorDigestInput 与 rolloutPolicyDigestInput 的 canonical SHA-256；rolloutPolicyDigestInput 不含自身 digest。
6. 对 ApprovalRound.canonicalPayload 计算 SHA-256(UTF8(schemaVersion + NUL) || canonical(payload))；SEC ApprovalRequest 的 payloadHash 必须逐字节一致。
7. 检查 RolePackage、Workflow、Manifest、Evaluation、Approval、Release、Batch、Target、Assignment 的交叉字段，任何不相符都拒绝作为语义正例。

上述 fixture 上游 AssetVersion 内容、dataset、gate 原始内容及签名私钥没有随设计包提供，因此它们的 source digest 只作为格式正确的外部引用；演算覆盖从这些固定引用到 package／Artifact／Evaluation／approval 的关系，不声称外部数据集或企业签名已经验证。fixture signatureRef 为非加密验证 URI，trustStatus=UNKNOWN。

## 5. 状态投影、事务与恢复边界

### 5.1 ApprovalRound 与 SEC 状态投影

SEC ApprovalRequest/Decision/ActionExecution 是唯一审批与 nonce 事实。创建审批请求和执行获批动作是不同命令；RBR 不得以本地状态推断 SEC 已批准、nonce 已消费或业务执行成功。`ApprovalRound.status` 按架构 §18.2 从 SEC 状态及 receipt 投影；每次更新必须记录 source request revision、SEC ID、payloadHash、receipt digest 和审计关联。SEC 暂时不可达时保留上次已核实投影并显示 stale/unknown reason，禁止再次消费 nonce。

同库且服务共同拥有单一 PostgreSQL transaction boundary 时可按架构 §18.3 单事务写入；分库时 SEC 只提交自己的 Decision/nonce/ActionExecution/outbox，RBR 消费唯一 receipt 后另行 CAS 更新 PackageRelease/Operation/Outbox/Audit。网络请求不放进数据库事务；超时结果未知时用 SEC request ID 查询/对账，不以新 nonce 重试原业务动作。

### 5.2 ReleaseTarget 与 Fleet Assignment 投影

PackageRelease/Batch 冻结目标与 Desired 期望，Fleet Assignment 是 Desired/Observed/ready 权威。RBR ReleaseTarget 保存 `sourceAssignmentRevision`，回执带 generation/sequence；只接受 tenant、Assignment、Release、Artifact digest 和 generation 全部匹配且序号更高的回执。旧 RUNNING TaskRun 继续使用已 pin Artifact/runtime，旧 PENDING 按显式策略阻断/取消/重审，不能因 rollback Release 覆写旧任务快照。

### 5.3 并发、重复请求及补偿

所有变更命令具有 expected revision、Idempotency-Key 和 canonical requestHash。跨域唯一键严格为 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段；`actor_kind` 采用 SEC Principal 的 `human/node/service/runtime`，route 使用规范化模板（参数段占位而非实例 ID）。requestHash 是冲突检测用载荷指纹，**不属于唯一键**。相同六段键/hash 返回首次 Operation；同键不同 requestHash 返回 409；不同键竞争相同 revision 只有一个 CAS 获胜，失败方读取新状态后重新评估守卫。共享跨域 canonical 向量尚缺，因此具体 canonical bytes 与公共中间件仍为 OPEN。外部 MES/ERP/QMS 已提交副作用不因配置 rollback 自动逆转；BusinessCompensation 必须另有业务事实、幂等键、审批及外部 receipt。

## 6. Database 与迁移建议（未实施）

本节列出后续 accepted ADR/Migration 的逻辑约束，不代表当前数据库已创建这些表、索引、触发器或约束。

### 6.1 数据库实现约束建议（后续 Migration）

| 表／约束 | 建议索引与写法 | 保护的不变量 |
|---|---|---|
| role_definition | UNIQUE(tenant_id, role_key)；revision CAS | 租户内岗位唯一、并发编辑不覆盖 |
| role_package | UNIQUE(tenant_id,id)；immutable payload；FK RoleDefinition tenant；UPDATE/DELETE trigger deny | 冻结内容不可改 |
| artifact_manifest/file | UNIQUE(tenant_id,artifact_id,path)；UNIQUE(tenant_id,artifact_id,object_digest,path)；manifest immutability | 文件清单完整、路径唯一 |
| evaluation_run | FK artifact + tenant；unique(run id)；index artifact/content/binding/status | 评估必须属于相同租户和精确产物 |
| approval_round | UNIQUE(tenant_id,package_release_id,round_no)；UNIQUE(tenant_id,sec_request_id) | RBR round 与 SEC request 一对一 |
| SEC nonce consume | UNIQUE(tenant_id,nonce_hash)；UNIQUE(tenant_id,approval_request_id,action_execution_id) | nonce 最多消费一次 |
| package_release | UNIQUE(tenant_id,id)；revision CAS；source/target FK | 血缘不悬空；终态更新可线性化 |
| active rollback | 部分唯一索引(source_release_id,target_release_id,scope_digest) WHERE state IN (PENDING_APPROVAL, APPROVED, CANARY, ONLINE_EVALUATING, PAUSED, ROLLOUT) | 同一活动 source/target/scope 不并发回滚 |
| release_batch | UNIQUE(tenant_id,release_id,batch_no)；active batch partial unique index | 扩量最多创建一个当前批 |
| release_target | UNIQUE(tenant_id,batch_id,assignment_id)；外键 Assignment tenant | 一个目标每批只有一条投影 |
| assignment receipt | UNIQUE(assignment_id,assignment_generation,observed_sequence) | 旧回执不可覆盖新 Desired |
| release_operation | UNIQUE(tenant_id,actor_kind,actor_id,method,route_template,idempotency_key)；另存 request_hash 与首响应摘要 | 六段键内同 hash 重放首 Operation；同键异体 409；requestHash 不进 UNIQUE |
| outbox / audit | UNIQUE(event_id)；Audit append-only，无 UPDATE/DELETE | 重投不重复业务处理、审计不可改写 |

约束名、隔离级别、分区和保留期限属于后续 accepted ADR/Migration 设计。本表是 proposed 逻辑约束，不表示数据库当前已有这些约束。
