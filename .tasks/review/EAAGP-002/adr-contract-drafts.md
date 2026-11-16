# EAAGP-002 ADR 与跨域契约草案

- 文档状态：Draft，供评审
- 所有 ADR 状态：**proposed**
- 所有正式 ADR 编号：**待 Manager 分配**
- 基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 依据：[架构设计包](architecture-design-package.md)、[差距分析](gap-analysis.md)、[发布状态机](release-state-machine.md)、[字段契约](data-structures.md)、[机读 Schema](data-contracts.schema.json)
- 约束：本文不是共享 ADR 的批准或替换，不修改 `docs/adr/`，不构成编码、Migration、发布或验收授权。
- 2026-11-16 追加说明：按 TC-D3-QA-02 §5.2／QA02-F02 补齐 §1～§9 的**六项 proposed ADR 草案**和**六组跨域契约草案**；只补设计，不改 §10 原文，不把任何草案标为 accepted。

## 1. 草案清单与决策依赖

| 临时 ID | 正式编号 | 状态 | 主题 | 覆盖的差距／设计章节 | 必须参与的评审方 |
|---|---|---|---|---|---|
| RBR-ADR-01 | 待 Manager 分配 | proposed | 不可变岗位包、构建产物与 canonical digest | D-RBR-01／02；arch §4.1～§6、§5 | Architect、Developer、DBA／QA |
| RBR-ADR-02 | 待 Manager 分配 | proposed | 评估绑定、失效矩阵与发布门禁 | D-RBR-03；arch §4.5、§7.1～§7.2 | Architect、EVA Owner、Security、QA |
| RBR-ADR-03 | 待 Manager 分配 | proposed | SEC 单一审批事实、payloadHash／nonce 与两阶段 Round 投影 | D-RBR-04；arch §4.6、§7、§18 | Architect、SEC Owner、Security、Human |
| RBR-ADR-04 | 待 Manager 分配 | proposed | ReleaseWorkflow／PackageRelease 双状态机与命令并发 | D-RBR-05；arch §4.7～§4.8；状态机 §1～§4、§12 | Architect、Developer、QA |
| RBR-ADR-05 | 待 Manager 分配 | proposed | 冻结灰度批次、样本／在线门禁与暂停恢复 | D-RBR-06；arch §4.9、§19；状态机 §5～§7 | Architect、业务 Owner、Fleet／Runtime、QA |
| RBR-ADR-06 | 待 Manager 分配 | proposed | 回滚血缘、Assignment 收敛与外部业务补偿边界 | D-RBR-07／08；arch §4.11、§20；状态机 §8 | Architect、Fleet／Runtime、业务 Owner、Human |

> 上表临时 ID 仅为本文件索引，**不是** `gap-analysis.md` 的 D-RBR-01～09 差距编号，也不是正式架构编号。RBR-ADR-01 依赖 RBR-ADR-02 的评估证据和 RBR-ADR-03 的审批事实；RBR-ADR-04 依赖前三者；RBR-ADR-05／06 依赖 RBR-ADR-04 的状态权威。任何一项未获 Manager 编号与跨域确认前，不进入实施。

---

## 2. RBR-ADR-01：不可变岗位包、构建产物与 canonical digest

**状态：proposed；正式编号：待 Manager 分配。** 关联：INV-01、INV-04、INV-14。

### Context

现状的岗位包、构建产物和审批内容主要依赖服务约定保持不可变；Definition 与 Version 的废弃语义、评估投影和内容身份边界不清。Release 需要的是可复算、可下载、可审计的**内容身份**，而不是可变的当前状态投影。若 packageDigest／contentDigest 覆盖不完整，构建重试、节点下载、审批和回滚都会出现“同一 ID、不同内容”的分叉。

### Decision（待批准）

1. **RolePackage 不可变**：冻结后的 `frozenPayload`、`packageDigest` 和血缘不可原地修改；RoleDefinition 的后续编辑不 UPDATE 已冻结包。变化通过新 RolePackage 和新 Release 表达。
2. **BuildArtifact 不可变**：Artifact 及其 `ArtifactManifest` 不可 UPDATE；需要变化时创建新 `artifactId`。`contentDigest = SHA-256(canonical(ArtifactManifest))`，Manifest 内 `files[]` 按规范路径排序，每个文件以 `objectDigest` 寻址。
3. **三种 digest 职责分离**：`packageDigest` 固定完整岗位包＋闭包＋知识＋策略＋Runtime 范围；`contentDigest` 固定完整 Artifact 内容；`evaluationBindingDigest` 固定 Artifact／dataset／gate／runtime／baseline／输入快照；`payloadHash` 固定审批 payload。四者不得互相替代。
4. **canonical 规则单一来源**：UTF-8、无 BOM、对象键按 Unicode 码点排序、数组仅在契约声明时排序、路径用相对 POSIX、digest 带 `sha256:` 前缀；算法或 canonicalSchemaVersion 变化创建新对象和新信任链。
5. **秘密只存 secretRef**：Artifact、Manifest、日志、事件、审计和 UI 不出现秘密原文；构建时发现明文即 FAILED，不以关闭扫描换取通过。
6. **构建失败与清理可追溯**：重试创建新 BuildJob attempt，不覆盖旧记录；对象存储成功而 DB 失败产生的孤儿对象异步回收，不影响已引用对象；对象存储不支持条件写时以 objectDigest 寻址＋回读校验＋DB 唯一约束兜底。

### Alternatives considered

- **以“当前最新版本”作为可发布身份**：无法保证节点下载和审批内容一致，否决。
- **只对 payload 做 digest，不对完整 Manifest 做 digest**：无法覆盖逐文件内容和路径，否决。
- **允许 Artifact 原地重建并复用 artifactId**：破坏节点缓存和签名语义，否决。

### Consequences

- 正面：历史可复现、构建可比较、节点下载身份稳定、审批与回滚有确定内容边界。
- 成本：需要 expand／backfill、对象存储校验、重复构建比较和历史异常处置；已冻结秘密不能直接擦除，只能作废并新建安全版本。
- 回滚：代码与 Compiler 可回滚；已创建的 Artifact／Manifest／审计不可删除；破坏性收缩只能 roll-forward。

### Open questions

- 历史 Artifact 的 digest 异常如何隔离与重新构建，谁有批准权。
- 重复构建产生差异时的分类词表和可接受差异范围。
- 对象存储保留策略与 legal hold 的最终数值由谁批准。

### 证据与边界

以上为 [architecture-design-package.md](architecture-design-package.md) §4.1～§4.4、§5、§6.1 与 [data-contracts.schema.json](data-contracts.schema.json) 的显式化，不新增生产实现或 Migration 授权；DESIGN-E0 只验证示例的 canonical／digest 绑定，不证明真实对象存储或节点下载。

---

## 3. RBR-ADR-02：评估绑定、失效矩阵与发布门禁

**状态：proposed；正式编号：待 Manager 分配。** 关联：INV-05、INV-06。

### Context

现有评估容易把“运行完成”“技术检查通过”“业务质量合格”“安全硬门禁通过”混成一个布尔值；dataset／gate／runtime／baseline 或 Artifact 内容变化后，旧结论可能被继续沿用。Release 审批必须以可复算的评估绑定和明确的失效语义为前提。

### Decision（待批准）

1. **EvaluationRun 绑定五类事实**：`artifactId`、`contentDigest`、`datasetVersionId／datasetDigest`、`gateVersionId／gatePolicyDigest／gateDigest`、`runtimeVersion`、`baselineArtifactId／baselineDigest`，并计算 `evaluationBindingDigest`。绑定不同即不适用。
2. **运行状态与结论分开**：`status=COMPLETED` 不等于 `gateDecision=PASSED`；`gateDecision` 使用 PASSED／FAILED／INSUFFICIENT_EVIDENCE／NOT_EVALUATED。`applicability` 是查询时计算的 CURRENT／STALE／UNRESOLVED，并带 `staleReasons`，不改写历史结果。
3. **按类型分型**：`technical` 只证明结构与 digest 等技术条件；`quality` 需要 EVA 的版本化数据和真实指标；`security` 需要 SEC／EVA 的明确证据。Release 所需类型由 `evaluationPolicy` 决定，缺任一必需结论不得审批。
4. **失效矩阵强制**：Artifact 内容、dataset／gate／runtime／baseline、approvedScope、riskSummary、approvalPolicyVersion 或审批到期／撤权变化，按 [architecture-design-package.md](architecture-design-package.md) §7.2 映射到 STALE／SUPERSEDED／EXPIRED 及“新评估／新 Release”处理；密钥轮换不自动失效审批，但必须按轮换协议验签或重签。
5. **证据不覆盖**：评估证据追加式保存；validator／gate／dataset 升级生成新 evaluationId／validationId，不覆盖旧结论。
6. **DESIGN-E0 边界**：示例中的 `evaluationBindingDigest` 由参考模型实算；真实 EVA 数据集、指标和 gate 结论仍属 NOT RUN。

### Alternatives considered

- **以最新 Artifact 自动复用旧评估**：无法证明 dataset／gate／runtime 仍适用，否决。
- **把 quality 与 technical 合成单一 PASS**：会掩盖证据缺失，否决。
- **评估结果原地更新**：破坏历史审计，否决。

### Consequences

- 正面：审批输入可复算，失效原因可解释，质量与安全证据不会被技术检查冒名。
- 成本：需要 EVA／Dataset／Gate 版本化、评估查询和 UI 失效提示；历史评估需要回填适用性。
- 回滚：保留旧评估与旧结论，只回退查询逻辑；不得删除已产生的评估证据。

### Open questions

- 各岗位类型的必需评估类型与最低证据等级由谁批准。
- 评估失效后的重评 SLA 和阻断窗口。
- 指标原始证据的保留期限与访问权限。

### 证据与边界

依据 [architecture-design-package.md](architecture-design-package.md) §4.5、§7.1～§7.2 与 [data-contracts.schema.json](data-contracts.schema.json) 的 `evaluationRun`；本文不声称已有 EVA 生产数据或真实 gate 结论。

---

## 4. RBR-ADR-03：SEC 单一审批事实、payloadHash／nonce 与两阶段 Round 投影

**状态：proposed；正式编号：待 Manager 分配。** 关联：INV-06、INV-08、INV-15。

### Context

审批、消费和执行曾存在“RBR 自己保存一套决定”的风险；RBR Round 是业务轮次和 UI 聚合，不应拥有独立的 Decision、nonce 或 ActionExecution 真相。跨服务如果各自写状态，会出现“审批已消费但业务未核实”被显示成成功，或 nonce 被重复消费。

### Decision（待批准）

1. **SEC 是审批、nonce 与 ActionExecution 的唯一权威**：RBR ApprovalRound 只保存业务投影和关联 ID；不创建并行 Decision、nonce 或执行记录。
2. **双向关联**：`ApprovalRound.secApprovalRequestId → SEC ApprovalRequest.id` 且 `ApprovalRequest.rbrRoundId → ApprovalRound.id`；`secDecisionIds[] → SEC ApprovalDecision.id`，`secActionExecutionId → SEC ActionExecution.id`；每个键 tenant-scoped，并要求 `resourceRef`、`releaseId`、`payloadHash` 一致。
3. **payloadHash 单点锁定**：RBR 的 canonical payload、SEC ApprovalRequest、每条 ApprovalDecision、ActionExecution 与 ReleaseSignature 必须使用同一 `payloadHash`；payload 创建后不可单独编辑。
4. **nonce 仅 SEC 原子消费一次**：SEC 在唯一事务中锁定 Request、校验 Principal／职责分离／Action／resourceRef／dataScope／payloadHash／approvedScope／policy digest／有效期／key 状态，并同时写 Request、ActionExecution 和 SEC outbox；回滚时 nonce 与 Execution 一起回滚。
5. **两阶段投影**：SEC Request=CONSUMED 且 RBR 尚未核实唯一 business receipt 时，Round 只能是 `CONSUME_PENDING`，禁止重消费、不得显示审批已消费成功；只有 ActionExecution.state=SUCCEEDED、reconciliationState 已核实、businessReceiptDigest 非空且 RBR 校验 Release CAS 与同一 payloadHash 后，Round 才投影 `CONSUMED`。
6. **Decision 与 ApprovalDecision 严格分开**：授权 `Decision.decisionId／effect` 是审计关联事实，只接受 PERMIT；不得混作 ApprovalDecision ID，也不得写入 `secDecisionIds`。
7. **失败关闭**：SEC STALE／SUPERSEDED／REVOKED／EXPIRED 直接映射同名 Round 状态；孤立、digest 不一致或未知 receipt 进入 quarantine／对账，不盲重试、不宣称业务成功。

### Alternatives considered

- **RBR 自建审批状态机并与 SEC 双写**：会出现两个事实源，否决。
- **消费后立即显示 CONSUMED**：违反“SEC APPROVED ≠ 发布成功”，否决。
- **RBR 与 SEC 共库同事务**：当前没有确定唯一事务所有者与一致性边界，列为未来选项，不作默认。

### Consequences

- 正面：审批事实唯一、nonce 不重复、UI 不把“已消费”误显示为“已成功”。
- 成本：跨服务对账、quarantine 处置和两阶段 UI 状态；需要 SEC 提供稳定 receipt 与事件投影。
- 回滚：只回退投影和 UI 文案，不回退已消费 nonce 或已产生的审批事实；异常按 quarantine 处理。

### Open questions

- 共库／同服务事务的最终拓扑由 SEC／RBR owner 何时决定。
- 业务 receipt 的权威格式、核实人和超时处置。
- 审批到期、撤权与签名 key 撤销的交叉优先级。

### 证据与边界

依据 [architecture-design-package.md](architecture-design-package.md) §4.6、§7、§18 与 [release-state-machine.md](release-state-machine.md) §9；两阶段投影已在 DESIGN-E0 的 002／003 参考模型和示例中体现，但真实 SEC 服务、跨服务事务和 receipt 核实仍 **NOT RUN**。

---

## 5. RBR-ADR-04：ReleaseWorkflow／PackageRelease 双状态机与命令并发

**状态：proposed；正式编号：待 Manager 分配。** 关联：INV-07、INV-08、INV-11。

### Context

“申请受理”“审批通过”“Assignment Desired”“Observed 回执”“ready”是五种不同事实；若只用一个 Release 状态表达，会把控制面命令受理误当作节点已收敛。准备过程中的构建、评估和重试也不应与审批后的发布状态混在一起。

### Decision（待批准）

1. **双状态机**：`ReleaseWorkflow` 管理 DRAFT、VALIDATING、BUILDING、OFFLINE_EVALUATING、AWAITING_APPROVAL、READY_TO_RELEASE、FAILED、CANCELLED、SUPERSEDED 的准备和重试；`PackageRelease` 只在最终 Artifact 和合格 EvaluationRun 存在后创建，管理审批和发布后状态。
2. **状态权威分层**：命令受理、审批通过、Desired、Observed、ready 分开持久化；`ReleaseTarget` 只是 Fleet Assignment 的只读回执投影，客户端不能直接写 `assignmentReady`。
3. **命令协议**：所有写操作带 `If-Match`／expectedRevision；revision 不匹配返回 409，不自动覆盖；命令以 `Idempotency-Key` 去重，同键同载荷返回首结果，同键异载荷 409。
4. **合法／非法流转显式化**：以 [release-state-machine.md](release-state-machine.md) §12 的逐行转换协议为准；非法跳转不通过“补一个中间状态”绕过。
5. **暂停不终止 RUNNING**：PAUSED 阻止新批次和新任务，已 RUNNING 的 TaskRun 保持原 pinned Artifact 继续到自身终态；旧 PENDING 在派发点按 digest／epoch fail-closed。
6. **一个 DSH 进程一个 active Artifact**：不并行热切换多 Artifact；需要并行时走新 Assignment／新 Release，不改变已接受约束。
7. **审计与 Outbox 同事务**：状态前后值、actor、authzDecisionId、错误和关联 evidenceRef 追加写入；Outbox 不携带秘密。

### Alternatives considered

- **单状态机覆盖构建到发布**：无法区分准备失败与发布失败，也无法正确表达暂停／回滚，否决。
- **由 ReleaseTarget 直接声明 ready**：绕过 Fleet 权威，否决。
- **允许命令重试覆盖 revision**：会产生丢失更新，否决。

### Consequences

- 正面：状态语义清晰，命令可幂等重试，发布与节点收敛可分开排查。
- 成本：状态数量、UI 映射和运维培训增加；需要 ReleaseOperation／Outbox 的可靠投递。
- 回滚：状态机代码可回退；已写入的释放操作和审计不可删除；破坏性状态收窄只能 roll-forward。

### Open questions

- 暂停期间 Desired 是撤回还是保持并拒绝新任务，需 Human／Runtime 决定。
- 部分失败后的自动恢复边界与人工介入点。
- 状态机版本升级时的历史状态迁移策略。

### 证据与边界

依据 [architecture-design-package.md](architecture-design-package.md) §4.7～§4.8、§8 与 [release-state-machine.md](release-state-machine.md) §1～§4、§12；本文不声称已有状态机实现或生产迁移。

---

## 6. RBR-ADR-05：冻结灰度批次、样本／在线门禁与暂停恢复

**状态：proposed；正式编号：待 Manager 分配。** 关联：INV-09、INV-11。

### Context

灰度发布若允许客户端枚举目标、按“当前比例”动态计算或跳过样本门禁，会出现越出 approvedScope、重复计数和把部分成功写成 ACTIVE。暂停／恢复也需要明确“暂停的是发布控制，不是运行中任务”。

### Decision（待批准）

1. **目标冻结**：创建 PackageRelease／batch 时服务端在 approvedScope 内解析 eligible Assignment；客户端只传 selector，不提供实例枚举作为权威。`approvedScope.selectorDigest` 固定获批规则，`candidateSnapshotDigest` 固定每个 batch 的完整候选快照，两者不得混用。
2. **确定性批次**：候选集按 `SHA-256(packageReleaseId || NUL || assignmentId)` 升序；累计 basis points B1…Bk 严格递增、B0=0、Bk=10000；第 i 批目标数为 `ceil(N×Bi/10000) − ceil(N×B(i−1)/10000)`；零目标阶段不创建空批次。`batchNo` 从 1 连续，只允许一个活动批次。
3. **样本与在线门禁**：启动前必须有 Human 核准的 `cumulativeStagesBps`、`minSampleSize`、`observationWindowSeconds`、`maxFailureCount` 或 `failureRateThresholdBps`；任一必需阈值 null、阶段为空或与 payloadHash／policy 不一致即 DENY。
4. **下一批守卫**：当前批所有强制 Assignment.ready=true；Fleet Observed 与 Desired digest 一致且新鲜；样本达到 minSampleSize；观察窗完整；失败计数／比例低于阈值；在线 EvaluationRun 为 COMPLETED＋PASSED＋CURRENT 且 binding／窗口匹配；审批、签名、策略有效；无 drift、revocation 或 blocker。守卫与下一批写入原子化。
5. **不足与部分失败**：观察窗内样本不足持久化 `EVALUATING`／`PENDING`，advance 返回 `409 SAMPLE_INSUFFICIENT`；窗口结束仍不足置 `BLOCKED`／`INSUFFICIENT_EVIDENCE` 并阻断下一批；部分失败置 Release=PAUSED、batch=BLOCKED／FAILED，只对失败目标创建同批新 Attempt，不重置成功目标或扩大范围。
6. **暂停／恢复**：暂停不下发新 Desired；已发 Desired 按已核准策略撤回或保持但 `acceptNewTasks=false`；RUNNING 不终止。恢复必须重验审批、签名 key、评估适用性、目标兼容、Fleet lease、最新 Desired／Observed、健康、drift、风险策略和在线窗口，任一未满足仍 PAUSED。
7. **Human 决策数值不代填**：数值未定时字段保持 null，采用 fail-closed，不用“常用值”假装已批准。

### Alternatives considered

- **客户端上传目标实例列表**：无法防止越权枚举和超范围发布，否决。
- **按当前在线比例动态扩量**：不可复算且与审批 scope 脱钩，否决。
- **样本不足时自动扩量**：违反 fail-closed，否决。

### Consequences

- 正面：发布范围可复算，灰度推进可解释，部分失败不会污染已成功目标。
- 成本：需要候选快照、在线 gate 版本化和 Fleet 回执新鲜度；数值未定会阻止 start。
- 回滚：只回退批次与门禁实现；已发 Desired、Observed 和审计保留，不追写历史。

### Open questions

- 各风险等级的 minSampleSize、观察窗、失败分母／去重和重试分类。
- 暂停时 Desired 的最终行为与旧 PENDING 的统一处置。
- 紧急暂停／紧急回滚是否双人、时限和事后补审。

### 证据与边界

依据 [architecture-design-package.md](architecture-design-package.md) §4.9、§19 与 [release-state-machine.md](release-state-machine.md) §5～§7；DESIGN-E0 只验证冻结批次和不变量，真实 Fleet 收敛、样本统计和在线 gate 仍 **NOT RUN**。

---

## 7. RBR-ADR-06：回滚血缘、Assignment 收敛与外部业务补偿边界

**状态：proposed；正式编号：待 Manager 分配。** 关联：INV-12、INV-13。

### Context

回滚常被误做成“把旧 Release 状态改回 ACTIVE”，或假设配置回滚会自动撤销 MES／ERP／QMS 等外部业务写入。两者都会产生不可审计的状态覆盖或虚假的业务补偿声明。

### Decision（待批准）

1. **回滚创建新 Release**：`PackageRelease(operationKind=ROLLBACK)`，显式 `rollbackOfReleaseId`（被撤下的当前／失败 Release）和 `targetReleaseId`（目标历史 Release）；新 releaseId、新 revision、新 ApprovalRound、新签名、新批次和独立审计，不复用原 Release 的 Approval。
2. **目标资格重验**：批准前检查 target Artifact 未撤销、签名 key 当前可信、完整 Manifest digest 可复算、target evaluation 仍适用于目标 Runtime／dataset／gate、全部目标 OS／Agent／Runtime／asset 能力兼容、approvedScope 不超过原授权；任一失败拒绝创建或审批。
3. **活动回滚唯一**：相同六段幂等键且 requestHash 相同返回同一 rollback Release；同键异 hash 为 409；不同键指向同一 `(source,target,scope)` 且已有未终结回滚时返回 `409 ROLLBACK_ALREADY_ACTIVE`，不创建竞争版本。
4. **Assignment 收敛是 ACTIVE 前置**：只有 Fleet 权威 Assignment 对目标 digest 收敛、ready=true、required target set 完整且健康新鲜时，rollback Release 才可能 ACTIVE、source 才可能 SUPERSEDED；任一不收敛则 rollback Release=PAUSED，source 保持 PAUSED 并追加 `ROLLBACK_PENDING` blocker。
5. **TaskRun 边界**：已 RUNNING 的任务固定 taskRunId／artifactId／contentDigest／releaseId／Runtime，继续使用原版本到自身终态，rollback 不强杀或改写；旧 PENDING 在唯一派发检查点按 generation／Desired／Observed digest／ready／acceptNewTasks 判定，不匹配转 `FAILED_CLOSED`／`RELEASE_CHANGED`；新任务只从 ready 且接受新任务的 Assignment 创建。
6. **补偿独立**：外部 API、邮件、工单、付款等已产生业务结果不由配置 rollback 自动逆转；页面显示 `externalCompensationStatus=NOT_REQUESTED／REQUIRED／UNKNOWN／COMPLETED`，链接独立业务补偿流程和审计 ID。补偿需独立审批、幂等并取得 businessReceipt，RBR 只保存关联，不自动执行或宣称完成。
7. **回执去重**：重复回执按 Assignment epoch／sequence 去重，旧 epoch 不能覆盖较新 Desired；控制面重启从 DB Desired、Outbox 和最新 Observed 重建，不把旧 RUNNING／PENDING 混成当前状态。

### Alternatives considered

- **原地把旧 Release 改回 ACTIVE**：破坏签名和审计，否决。
- **回滚即自动调用外部补偿**：越过业务 Owner 审批和幂等，否决。
- **以 ReleaseTarget 状态替代 Assignment ready**：会产生第二 ready 来源，否决。

### Consequences

- 正面：回滚血缘可追溯，运行中任务不被强杀，外部补偿责任清晰。
- 成本：每次回滚都要新审批、新签名和新批次；需要 Fleet 回执与业务补偿系统的联调。
- 回滚：回滚 Release 本身可暂停／取消，不删除已产生的审批和审计；外部补偿只能由业务补偿流程回退。

### Open questions

- 回滚目标历史 Evaluation 是否可复用，必须由 EVA 适用性查询决定；输入不匹配就新评估。
- 外部业务补偿的可补偿性分类、责任人、证据形式和超时。
- 旧 PENDING 的终态码与业务通知模板。

### 证据与边界

依据 [architecture-design-package.md](architecture-design-package.md) §4.11、§20 与 [release-state-machine.md](release-state-machine.md) §8；本文不声称已有回滚实现、Fleet 收敛或外部业务补偿证据。

---

## 8. 六组跨域契约草案

以下六组契约是上述 ADR 的跨域输入／输出声明，全部 `proposed`，待 Manager 编号和双方确认；不替代任何已批准契约。

| 组 | 契约 | 本域权威 | 对端 | 关键不变量 | 状态 |
|---|---|---|---|---|---|
| X-01 | AST 权威依赖闭包（`closure-v1`） | 001 `role-closure-contract.json` | EAAGP-001 | 闭包只由资产域服务端计算；`partial／truncated／CLOSURE_MISMATCH` 必须失败关闭；RBR 不推造 closureSnapshotId／ACL／兼容结论 | proposed；C-06 设计对齐，实施前需 C-06 路径确认 |
| X-02 | SEC Principal／Decision／AuditEvent | 003 `data-contracts.schema.json` | EAAGP-003 | 003 是唯一机读权威；RBR 只保存 `authzDecisionId` 和投影，不另造 Decision；审计链由 SEC 生成 | proposed；C-02 设计对齐 |
| X-03 | SEC ApprovalRequest／ApprovalDecision／ActionExecution 与 RBR Round 两阶段投影 | 003 | EAAGP-003 | `payloadHash` 单点锁定；nonce 仅 SEC 原子消费；Round `CONSUME_PENDING → CONSUMED` 只在 receipt 与 Release CAS 核实后 | proposed；C-03 设计对齐；DESIGN-E0 RBR-10 已覆盖两阶段，实施前待 QA 复审 |
| X-04 | Release 签名、Manifest／Lease 与 Runtime 下发 | RBR `data-contracts.schema.json` `releaseSignature`／`artifactManifest` | DELIV／Runtime／Fleet | 签名覆盖 approval／round／artifact／contentDigest／evaluation／selector／dataScope／risk／policy／payloadHash；节点下载重算 digest；Lease 绑定 tenant／node／assignment／artifact | proposed；实施前需 DELIV／Runtime 确认 |
| X-05 | 六段幂等键与 requestHash | SEC 共享幂等契约 | SEC／各域 | `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段唯一；requestHash 单独存储，仅用于同键异载荷 409；新主体类型各自成键 | proposed；C-05 设计对齐，共享向量待 Manager 冻结 |
| X-06 | 共享文件与 additive Migration 顺序 | Manager 唯一集成人 | 001／002／003／共享 UI | `approvals.ts → asset-production.ts → fleet-v1.ts → RBR service/v1.ts → 共享 UI → migrations.mjs 最后登记`；各域先 expand，破坏性收缩 roll-forward | proposed；C-07 DESIGN_ALIGNED，不构成编码或 Migration 授权 |

> 六组契约的“设计对齐”不等于机读兼容或联调完成：`cross-domain-joint-review.md` 的 C-01～C-07 PASS 是 2026-11-10 的设计结论（`closedForImplementation=false`），不得据此声称已实施。

---

## 9. 评审顺序、生效条件与签核位

### 9.1 生效条件

1. Manager 为六项 ADR 分配正式编号，并确认与 `docs/adr/`、跨域评审结果无冲突。
2. SEC／AST／DELIV／Fleet／Runtime 对 X-01～X-06 的权威字段、失败语义和版本协商书面确认。
3. Security／QA 对审批、nonce、审计、评估失效和回滚反例给出可重复验证方案。
4. Developer 可实施性评审确认切片、共享文件顺序和 Migration 可执行性。
5. Human／业务 Owner 确认灰度数值、外部补偿、保留期限等仍未决决策；未确认项保持 null／fail-closed。

### 9.2 签核位（均未签核）

| 草案 | Architect | SEC | AST／DELIV／Fleet | Security／QA | Human／业务 | 结果 |
|---|---|---|---|---|---|---|
| RBR-ADR-01 | 待评审 | 知会 | 待评审（DELIV／Fleet） | 待评审 | 知会 | proposed |
| RBR-ADR-02 | 待评审 | 待评审 | 待评审（EVA） | 待评审 | 待政策确认 | proposed |
| RBR-ADR-03 | 待评审 | 待评审 | 知会（Fleet） | 待评审 | 待政策确认 | proposed |
| RBR-ADR-04 | 待评审 | 知会 | 待评审（Runtime／Fleet） | 待评审 | 知会 | proposed |
| RBR-ADR-05 | 待评审 | 知会 | 待评审（Fleet） | 待评审 | 待数值确认 | proposed |
| RBR-ADR-06 | 待评审 | 知会 | 待评审（Fleet／Runtime） | 待评审 | 待补偿确认 | proposed |

本表只是评审追踪模板，不构成任何签核，也不把任何 ADR 标为 accepted。

---

## 10. 设计返工跨域对齐摘要（仍为 proposed）

| 集成 review 项 | 本领域具体对齐 | 仍由谁确认 |
|---|---|---|
| C-01 Action 命名与注册 | 文内候选 action 统一符合 `<domain>.<noun>.<verb>` 三段形状；候选映射不等于注册，旧四段以上名不作为 SEC Action。共享 `action-registry.json` 尚不存在。 | SEC owner 提供唯一 accepted registry、候选/旧名映射和兼容窗口；C-01 仍 OPEN |
| C-02 Principal/Decision 权威 | SEC JSON 使用 Principal kind `human/node/service/runtime` 与 `requesterSubjectId` 等 subject 字段；授权 `Decision.decisionId/effect` 映射 RBR audit `authzDecisionId/effect`，并与 ApprovalDecision.id 严格分开。 | 共享 Principal/Decision schema、缓存失效和跨域拒绝语义未定；C-02 仍 OPEN |
| C-03 审批事实与消费 | RBR SEC 边界 schema 与当前 SEC ApprovalRequest/ApprovalDecision/ActionExecution 字段对齐；Round.id ↔ `rbrRoundId`、SEC request id、decision id、execution id 和状态投影双向关联；nonce 仅 SEC 原子消费。 | SEC MGR-SEC-01/02 与共享事务/receipt 拓扑仍未解决；C-03 保持 OPEN/BLOCKED |
| C-05 幂等 | 唯一键是 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段；requestHash 单独存储，仅用于同键异载荷 409。 | SEC 公共 middleware、canonical bytes 和共享向量 JSON 缺失；C-05 仍 OPEN/BLOCKED |
| C-06 AST 精确闭包 | 明确 AST 当前只提供 ownerVersionId/closureDigest/nodes/edges/algorithmVersion/partial/truncated；其余 RBR 冻结字段逐项映射为 unresolved，字段缺失即阻断 freeze。 | AST schema 扩展或权威关联响应和映射尚未接受；C-06 仍 OPEN/BLOCKED |
| C-07 共享文件和 Migration 顺序 | approvals.ts→asset-production.ts→fleet-v1.ts→RBR 隔离 service/v1.ts 注册→共享 UI→migrations.mjs 最后登记；各域独立 additive SQL 先 expand，所有共享文件唯一写入人串行。 | 仅 DESIGN_ALIGNED；不构成编码或 Migration 授权，实际 owner/Task Order 仍待定 |

### 10.1 Human 决策卡与安全默认

- 灰度累计批次 bps、首批规模、min sample、观察窗、失败计数/率、分母/去重、重试分类和紧急暂停/回滚双人规则均未决；对应字段保持 null、Human decision status=PENDING_HUMAN_DECISION、fail-closed=true。
- 旧 PENDING 是否统一在调度点 fail-closed、暂停时是否撤回 Desired、外部业务补偿责任与证据形式，分别由 Runtime/Fleet 和业务 Owner 决策；在决定前采用不扩散新任务、保持 RUNNING pinned、不宣称业务已补偿。
- 回滚目标的历史 Evaluation 是否可复用，必须由 EVA applicability 查询决定；输入不匹配就新评估，不根据“历史上通过”推断当前适用。

现有 ADR 草案编号仅为本地索引，不是正式架构编号。本摘要不接受 ADR、不关闭 C 项，也不授权编码、Migration 或真实发布。

## 勘误注（TC-D3-ARC-02，2026-11-13，Architect）

> 只追加，不覆盖上文。上文 §10 表格是 2026-11-06～11-09 修订时的状态快照，原文保留。下文行号为追加时的原文件行号；2026-11-16 在文件前部补入 §1～§9 后行号已位移，不改原文。

- **C-03／C-05／C-06 已通过，上文 `:9-11` 的“OPEN/BLOCKED”已过期。** 依据：
  - C-03：`../cross-domain-joint-review.md:31`，2026-11-09 复审即为 `PASS / DESIGN_ALIGNED`。
  - C-05、C-06（以及 C-03）：`../cross-domain-joint-review.md:216-230`，2026-11-10 Architect A 返工复审后 `C-01～C-07 全部 PASS；overall=DESIGN_ALIGNED，open=0`（`:223`）；C-05 由共享向量 `.tasks/review/validation/cross-domain-idempotency-vectors.json` 关闭（`:229`）。
  - 结构化结果：`../cross-domain-joint-review-results.json` 中 C-03（`:56-58`）、C-05（`:94-96`）、C-06（`:118-120`）均为 `"status": "PASS"`。
  - 本域任务单：`./task-order.md:108`（2026-11-10 状态行）。
- **同一表格 `:7-8` 的 C-01、C-02“仍 OPEN”同样已过期**（同上依据，2026-11-10 全部 PASS）；审核复盘只点名 C-03/05/06，此处一并说明，不改原文。
- **口径限制**：PASS 仅为 `DESIGN_ALIGNED`（设计对齐），`closedForImplementation=false`；不代表独立 QA、Human 验收或实施授权（`../cross-domain-joint-review.md:232`）。
- 平台 v2.1 差分见 `./tc-d3-arc-02-v21-diff-2026-11-13.md`（DRAFT，DSH 相关项待 TC-D3-AST-01）。本注未提交（D-16）。

## 变更记录

| 日期 | 变更 | 作者 | 状态 |
|---|---|---|---|
| 2026-11-13 | 追加 §10 跨域对齐摘要与勘误注 | Architect | proposed |
| 2026-11-16 | 按 QA02-F02 补齐 §1～§9 六项 ADR 草案与六组跨域契约草案；§10 原文保留 | Architect | proposed；未提交 |
