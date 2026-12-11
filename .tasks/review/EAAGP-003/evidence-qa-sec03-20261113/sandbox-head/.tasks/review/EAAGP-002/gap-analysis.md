# EAAGP-002 差距分析

- 状态：设计评审草案，不代表实现或验收完成
- 输入：[现状证据矩阵](./current-state-matrix.md)、[REQ-RBR](../../../docs/requirements/REQ-RBR-role-build-release.md)
- 基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 结论：现有系统已经具备“精确资产子集→中心编译→技术评估→窄 payload 签名→单 Assignment 收敛”的主链，但 REQ-RBR-001～008 没有一项可按详细设计完整关闭。

## 1. 核心判断

1. **主链存在不等于目标完成。** 当前 digest、评估和签名只覆盖较窄内容；不能把“已有真实发布脚本”解释为完整闭包、完整产物、审批失效和多节点灰度已通过。
2. **最大风险是事实混用。** 命令受理、审批通过、Assignment Desired 下发、节点 Observed 回执和实际 ready 是五种不同事实，当前 Release 动作把它们压缩成状态更新。
3. **审批不是完整安全边界。** 目前审批前检查同 Artifact／digest 的技术评估，但缺完整评估绑定、审批范围、策略、过期和职责分离。
4. **回滚必须上移到控制面。** 节点 previousArtifact 是局部原语，不能替代带独立审批、目标 Release、Assignment 切换和审计的 rollback PackageRelease。
5. **跨域契约是实施前置条件。** AST、SEC、EVA、Fleet／Runtime 未提供权威输入时，RBR 不应在 `v1.ts` 内另造一套资产、身份、质量或 ready 规则。

## 2. 优先级差距清单

优先级定义：P0 会造成未授权／不可追溯发布或错误接单；P1 使最低验收无法闭环；P2 影响运维、体验和规模化，但不能用来绕过 P0／P1。

| ID | 优先级 | 差距 | 当前风险 | 目标处理 | 需求映射 | 跨域依赖 |
|---|---|---|---|---|---|---|
| G-01 | P0 | RoleDefinition 无 revision 和完整版本化定义 | 并发覆盖、定义来源不清、无法证明冻结后不变 | 完整 definitionJson＋revision／If-Match＋不可变 RolePackage 快照 | 001 | AST、SEC |
| G-02 | P0 | 依赖闭包由客户端提交，packageDigest 覆盖不足 | 缺依赖、越权、知识／策略变化未被 digest 识别 | AST 返回权威闭包快照和 dependencyDigest；RBR 冻结完整 canonical payload | 002 | AST、SEC |
| G-03 | P0 | Artifact digest 只覆盖编译逻辑 JSON | 文件被替换或来源变化仍可能沿用同一发布身份 | Manifest＋逐文件 digest＋完整 contentDigest＋对象存储校验 | 003、004 | AST、Runtime |
| G-04 | P0 | 审批和签名 payload 过窄 | 范围、评估、策略变化后旧审批／签名被误用 | ApprovalRound、完整 payloadHash、签名覆盖同 payload、失效矩阵 | 005、006 | SEC、EVA |
| G-05 | P0 | 无职责分离、过期和撤权约束 | 提交者自批、过期审批继续发布 | 服务端主体、PDP、审批策略、expiresAt、STALE／SUPERSEDED | 006 | SEC |
| G-06 | P0 | 灰度动作不驱动 Assignment 和批次 | UI 显示 ACTIVE 但节点未 ready，或部分失败仍扩量 | ReleaseBatch／Target、冻结目标集、Observed 收敛、失败阻断 | 007 | Fleet、Runtime |
| G-07 | P0 | 无控制面 rollback Release | 无法证明回滚目标已审批兼容，新旧任务路由不清 | 新 rollback Release＋独立审计＋Assignment Desired／Observed 切换 | 008 | Fleet、Runtime、SEC |
| G-08 | P0 | 节点激活失败不能保证旧版继续运行 | 发布失败造成服务中断，却被误认为已回退 | 单 active Artifact 下分阶段激活，失败恢复旧进程并上报结构化证据 | 007、008、AC-13 | Runtime |
| G-09 | P1 | 无兼容矩阵、BuildJob 和构建日志 | 不兼容进入后期、构建不可重放、差异不可解释 | BuildJob、兼容矩阵、规范化、日志、BuildComparison | 003 | AST、Runtime |
| G-10 | P1 | 秘密扫描范围有限 | 产物文件或日志泄露明文秘密 | 构建输入、全部产物和日志扫描；只允许 secretRef | 003、004、AC-09 | SEC |
| G-11 | P1 | EvaluationRun 绑定不完整 | dataset／gate／runtime 改变仍沿用旧结论 | evaluationBindingDigest、适用性计算、失效原因和业务质量分型 | 005 | EVA |
| G-12 | P1 | 无在线门禁和样本不足语义 | 样本不足被当作通过，或失败批次后继续扩量 | OnlineEvaluationWindow、`insufficient_evidence`、观察窗和阻断原因 | 007、AC-15 | EVA、Fleet |
| G-13 | P1 | Release 写操作无幂等和调用方 revision | 重复命令、pause／rollout 竞态导致重复部署或状态回退 | Idempotency-Key、If-Match、条件 UPDATE、ReleaseOperation | 007、AC-14 | Fleet、SEC |
| G-14 | P1 | ReleaseWorkflow 表未使用 | 准备阶段无权威状态，失败重试和审批前血缘不清 | 工作流负责 DRAFT→评估／审批准备，PackageRelease 负责发布执行 | 003～007 | EVA、SEC |
| G-15 | P1 | 暂停／恢复仅改状态 | 新任务仍可接、恢复跳过失效门禁 | 暂停新批次和接单，保留 RUNNING；恢复前全量重验 | 007 | Fleet、EVA、SEC |
| G-16 | P1 | TaskRun 回滚边界未验收 | 旧 RUNNING 被改写，或错误承诺旧 PENDING 继续 | 固定旧 RUNNING；旧 PENDING 按当前约束失败关闭；新任务走 rollback Release | 008、AC-16 | Fleet、Runtime |
| G-17 | P1 | 无外部业务补偿契约 | 把配置回滚误述为 MES／ERP／QMS 撤销 | 独立补偿申请、审批、幂等键、businessReceipt，不自动重放 | 008 | 外部业务 Owner、SEC |
| G-18 | P2 | UI 缺失效、批次、payloadHash 和回执细节 | 操作者无法判断真实状态和阻断原因 | 全链时间线、审批轮次、批次目标、Desired／Observed、危险确认 | 001～008 | SEC、Fleet |
| G-19 | P2 | 无 additive Migration 和弃用窗口设计 | 升级锁表、旧节点误读、回退丢数据 | 扩展→双读／回填→切换→延后收缩，保留旧读路径 | 全部 | Manager、DBA、Fleet |
| G-20 | P2 | 实机与生产证据缺口 | 单节点／短期结果被过度声明 | E0–E3 分层验收；多节点 E2 和 E3 未满足时明确 NOT RUN | 全部 | QA、Fleet、企业环境 Owner |

## 3. 审批、评估与签名专项差分

### 3.1 当前链与目标链

当前链：

`Artifact 技术检查 passed → 查同 artifactId/digest 的 gate passed → approve 修改 Release → 对窄 payload 签名`

目标链：

`合格 EvaluationRun → 创建固定绑定的 PackageRelease → ApprovalRound 固定完整 payload → PDP／职责分离／双人决策 → 对同 payloadHash 签名 → Assignment Desired → 节点 Observed ready`

### 3.2 必须进入 approval payload 的字段

- tenantId、rolePackageId、rolePackageDigest；
- artifactId、contentDigest、artifactManifestDigest；
- evaluationRunId、evaluationBindingDigest、datasetVersionId、gateVersionId、runtimeVersion；
- approvedScope、riskSummary、approvalPolicyVersion；
- approvalRoundId、expiresAt、payloadSchemaVersion；
- 上述 canonical payload 的 payloadHash。

### 3.3 失效规则

| 变化 | 处理 | 禁止行为 |
|---|---|---|
| Artifact／contentDigest 改变 | 旧评估和旧审批均不适用；创建新 Artifact、新 EvaluationRun、新 Release | 只替换 Release 的 artifactId 后沿用审批 |
| dataset／gate／runtime 改变 | 旧评估不适用；重新评估并新開审批轮次 | 改 evaluationRunId 但保留原签名 |
| approvedScope 扩大 | 原 Release 不可原地扩围；创建新 Release／revision 和新审批 | 复用原 approvedScope 签名 |
| approvedScope 缩小 | 仍创建新 Release，避免已签名事实被改写；可按 Human 决策复用评估 | 把缩小范围当作无风险元数据修改 |
| risk／policy 改变 | 旧审批 STALE；按 SEC 策略新開审批轮次 | 沿用旧 approver 决策 |
| 审批过期／审批人撤权 | 阻止新部署和恢复；新建审批轮次 | 仅修改 expiresAt 延续旧签名 |
| 同轮重复相同决策 | 返回原决策或当前状态 | 生成第二条有效签名 |
| 不同请求体复用同一 Idempotency-Key | 409 `IDEMPOTENCY_PAYLOAD_MISMATCH` | 执行第二次写操作 |

## 4. 多节点灰度专项差分

### 4.1 目标事实模型

- **ReleaseBatch**：批次序号、冻结 selector、冻结目标 ID 集、计划比例、观察窗、门禁版本、状态和结果。
- **ReleaseTarget**：release×batch×assignment×runtimeInstance 的唯一事实，记录 Desired 操作、Observed 状态、artifactId／digest、ready 证据、lastError 和时间。
- **ReleaseOperation**：pause／resume／rollout／rollback 等命令的幂等、revision、请求者、受理结果和审计。
- **OnlineEvaluationWindow**：批次／范围、样本量、指标、gate 版本、结果；样本不足是独立结果，不是 passed。

### 4.2 批次推进条件

只有以下条件同时成立才允许下一批：

1. Release 审批有效、签名可验证、评估绑定仍适用；
2. 当前批全部目标已 ready，或全部失败目标已明确归类且策略允许继续；默认任何失败均阻断；
3. Assignment Observed artifactId＋digest 与 Release 一致，Fleet 心跳、能力和依赖就绪；
4. 在线样本达到最小量、观察窗结束且 gate passed；
5. 没有更新的 pause／rollback 操作，没有未解释的 drift；
6. 下一批目标仍在 approvedScope 内。

“请求已返回 200”“Desired 已保存”“实例有心跳”均不是推进条件。

## 5. 回滚与外部补偿专项差分

### 5.1 回滚语义

- 回滚不是把旧 Release 行改回 ACTIVE，而是创建新的 rollback PackageRelease。
- `rollbackOfReleaseId` 指向被撤下的 Release，`targetReleaseId` 指向希望恢复的历史 Release。
- 目标 Artifact 必须仍存在、digest 可验证、与当前 Runtime／节点能力兼容；评估只在完整绑定相等且策略允许时复用。
- 回滚经审批后，以 Assignment Desired 切换，等待每个目标 Observed ready；旧 Release 在合适时点标记 SUPERSEDED，而不是预先伪装成功。
- 一个 DSH 进程只有一个 active Artifact 的约束保持不变，不承诺运行中热切换。

### 5.2 TaskRun 边界

| 任务类别 | 回滚后的目标行为 |
|---|---|
| 已 RUNNING | 保留原 assignmentId、releaseId、artifactId、runtimeVersion、ContextSnapshot；不强制重派 |
| 已 COMPLETED／FAILED | 历史事实不变 |
| 旧 PENDING，尚未派发 | 按当前 Assignment 一致性约束失败关闭，记录 `TASK_RELEASE_MISMATCH` 或等价结构化原因；不得承诺继续执行 |
| 回滚后的新任务 | 只从已 ready 的 rollback Assignment 创建，固定 rollback Release 和 Artifact |

### 5.3 外部业务补偿

配置回滚只改变后续运行配置，不撤销外部系统已发生的写入。补偿必须由业务 Owner 定义独立动作，至少包括：原始 TaskRun／业务操作、businessTransactionId、补偿类型、幂等键、审批、执行回执和 businessReceipt。不得自动重放原写入，也不得因 rollback Release ACTIVE 就标记业务已补偿。

## 6. 跨域依赖与假设

| 依赖方 | RBR 需要的权威契约 | 本设计假设 | 未满足时的处理 |
|---|---|---|---|
| EAAGP-001／AST | 精确 AssetVersion、不可变 contentDigest、传递依赖闭包、deprecated／tenant／ACL、知识 snapshotId、兼容性结果 | 冻结时返回带 dependencyDigest 的闭包快照 | 不自行猜测依赖；阻止生产构建，提交 Manager 协调 |
| EAAGP-003／SEC | 服务端主体、租户／对象级 PDP、职责分离、审批轮次／撤权／过期、审计、密钥轮换 | 返回 authzDecisionId 和 approvalPolicyVersion；跨租户默认拒绝 | 不接受客户端 approverId；发布保持不可审批 |
| EVA | 版本化 Dataset／Gate、真实 EvaluationRun、在线分桶和样本不足 | 返回不可变 evaluationBindingDigest 与 gateDecision | 技术检查不得冒充业务质量；停止审批或扩量 |
| Fleet | Assignment 原子目标更新、接单门禁、批次目标查询、旧 PENDING 失败关闭 | ready 只由 Observed 派生 | 不创建“假 ready”目标；停止发布推进 |
| Runtime | 单 active Artifact、验签、完整 digest、能力／依赖／心跳、激活失败恢复旧版 | 提供结构化 Observed 和错误证据 | 实机未通过前不声明灰度／回滚完成 |
| Manager／DBA | 共享文件串行、Migration 窗口、对象存储抽象和回退窗口 | additive 先扩展后切换 | 不并行修改共享文件，不做破坏性 Migration |

## 7. Human 待决策事项

1. 紧急回滚是否允许简化审批；若允许，适用的范围、最长时限、双人复核和事后补审要求。
2. 双人审批和职责分离规则：提交者、构建者、发布者、审批者哪些身份必须不同。
3. 灰度阈值、最小样本量、观察窗、失败容忍度和 drift 处理；本设计默认失败和样本不足均阻断。
4. 回滚后旧 PENDING 是否维持当前“失败关闭”；建议保持，不为回滚引入隐式改派。
5. 证据保留期限、生产灰度范围和 E3 准入条件。
6. 是否接受 additive Migration、旧 API 弃用窗口及最终收缩时机。
7. 签名密钥轮换、撤销和紧急换签的企业责任方与重叠期。

## 8. 风险与非目标

### 风险

- 在共享 `v1.ts`／`fleet-v1.ts` 并行修改造成契约分叉；
- 为了赶进度把技术评估标成业务质量通过；
- 用 UI 状态或模拟心跳代替 Assignment Observed；
- 原地修改已批准 Release，导致签名和审计失真；
- 回滚时自动重放外部写入，造成二次业务副作用；
- 破坏性 Migration 使旧节点无法读取或无法回退。

### 非目标

- 本任务不实现代码、不执行 Migration、不真实发布、不创建 QA 验收结论；
- 不引入新 Orchestrator、新框架或多 active Artifact 运行时；
- 不设计 MES／ERP／QMS 的具体补偿业务逻辑；
- 不承诺未经容量评审的性能数字或生产可用性。

## 9. 差距到交付物映射

| Task Order 差分 | 主要差距 | 目标交付位置 |
|---|---|---|
| D-RBR-01 | G-01、G-02 | [架构设计包](./architecture-design-package.md) §4.1～§5 |
| D-RBR-02 | G-03、G-09、G-10 | [架构设计包](./architecture-design-package.md) §4.3～§6 |
| D-RBR-03 | G-11 | [架构设计包](./architecture-design-package.md) §4.5、§7 |
| D-RBR-04 | G-04、G-05 | [架构设计包](./architecture-design-package.md) §4.6、§7；[ADR 草案](./adr-contract-drafts.md) |
| D-RBR-05 | G-06、G-13～G-15 | [发布状态机](./release-state-machine.md) |
| D-RBR-06 | G-06、G-12 | [发布状态机](./release-state-machine.md) §6～§7 |
| D-RBR-07 | G-07、G-16、G-17 | [发布状态机](./release-state-machine.md) §8 |
| D-RBR-08 | G-06～G-08、G-16 | [架构设计包](./architecture-design-package.md) §8；[验收计划](./acceptance-plan.md) |
| D-RBR-09 | G-18、G-19 | [架构设计包](./architecture-design-package.md) §10～§12；[实施切片](./implementation-slices.md) |
