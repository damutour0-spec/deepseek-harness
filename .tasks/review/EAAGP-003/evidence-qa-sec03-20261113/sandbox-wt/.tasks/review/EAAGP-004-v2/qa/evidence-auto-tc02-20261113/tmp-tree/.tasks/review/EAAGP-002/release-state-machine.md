# EAAGP-002 发布状态机设计

- 状态：`proposed`，待评审
- 上位契约：[architecture-design-package.md](./architecture-design-package.md)
- 现状差距：[current-state-matrix.md](./current-state-matrix.md) REQ-RBR-007／008
- 核心原则：ReleaseWorkflow 与 PackageRelease 分离；控制面状态、Assignment Desired、节点 Observed 和 ready 不互相冒充。

## 1. 状态权威与事实分层

| 层次 | 权威对象 | 回答的问题 | 明确不能回答 |
|---|---|---|---|
| 准备过程 | ReleaseWorkflow／BuildJob／EvaluationRun | 岗位包是否已构建、评估并进入审批准备 | 节点是否已部署 |
| 审批事实 | ApprovalRound／Decision／Signature | 指定 payloadHash 是否获批、由谁批准、何时过期 | 发布命令是否执行 |
| 发布意图 | PackageRelease／ReleaseBatch／ReleaseOperation | 要在何范围执行哪个 Artifact，当前推进到哪一步 | 节点是否真实 ready |
| 调度意图 | RuntimeAssignment Desired | 实例×岗位应使用哪个 Release、是否允许新任务 | 节点已经激活该 Release |
| 运行事实 | Assignment／Instance Observed | 实际 artifactId、digest、健康、能力和接单状态 | 审批是否有效 |
| 执行事实 | TaskRun | 任务创建时固定哪个 Release／Artifact／Runtime | 外部业务写入是否可撤销 |

合法推进必须沿权威链读取，不允许 UI 或 ReleaseTarget 客户端直接写 ready。

## 2. ReleaseWorkflow 状态机

### 2.1 状态定义

| 状态 | 含义 | 可执行动作 |
|---|---|---|
| DRAFT | 已选择不可变 RolePackage，尚未校验 | validate、cancel |
| VALIDATING | 校验闭包、权限、兼容矩阵和构建输入 | 由校验结果推进或失败 |
| BUILDING | BuildJob 正在执行 | 查询、取消（若未 FINALIZING） |
| OFFLINE_EVALUATING | Artifact 已生成，必需评估正在执行 | 查询；失败后可新评估 |
| AWAITING_APPROVAL | PackageRelease 和 ApprovalRound 已创建 | 审批、拒绝、取消 |
| READY_TO_RELEASE | Release 已批准并签名 | 只能转交 PackageRelease 发布动作 |
| FAILED | 准备阶段失败，保留 errorCode 和失败对象 | retry 创建新 attempt／revision |
| CANCELLED | 尚未发布前取消 | 只读 |
| SUPERSEDED | 被新的 Workflow 替代 | 只读 |

### 2.2 合法流转

| 当前状态 | 事件／条件 | 下一状态 | 同事务副作用 |
|---|---|---|---|
| DRAFT | validate 受理 | VALIDATING | revision+1、Operation／Audit |
| VALIDATING | 全部校验通过，BuildJob 创建 | BUILDING | 关联 buildJobId、Outbox |
| VALIDATING | 闭包／权限／兼容／秘密失败 | FAILED | 结构化错误 |
| BUILDING | BuildJob SUCCEEDED 且 Artifact 完整 | OFFLINE_EVALUATING | 固定 artifactId／digest |
| BUILDING | BuildJob FAILED／CANCELLED | FAILED 或 CANCELLED | 保留日志和 attempt |
| OFFLINE_EVALUATING | 必需评估合格，Release＋ApprovalRound 创建 | AWAITING_APPROVAL | 关联 packageReleaseId |
| OFFLINE_EVALUATING | 评估失败／不适用 | FAILED | 保留 evaluationRunId 和原因 |
| AWAITING_APPROVAL | Release APPROVED＋签名原子完成 | READY_TO_RELEASE | 不写 Assignment |
| AWAITING_APPROVAL | 审批拒绝 | FAILED 或 CANCELLED（按拒绝策略，默认 FAILED） | 保留拒绝原因 |
| FAILED | retry 且原失败可重试 | VALIDATING 或 OFFLINE_EVALUATING | 新 revision／attempt，不覆盖历史 |
| DRAFT／VALIDATING／BUILDING／OFFLINE_EVALUATING／AWAITING_APPROVAL | cancel 合法受理 | CANCELLED | 阻止后续副作用 |
| 任意非终态 | 新 Workflow 明确替代 | SUPERSEDED | 记录替代关系 |

READY_TO_RELEASE 是 Workflow 的终态之一；后续 CANARY 等状态只修改 PackageRelease，不回写 Workflow 为“已部署”。

### 2.3 非法流转示例

- DRAFT→OFFLINE_EVALUATING：无 Artifact，拒绝。
- BUILDING→AWAITING_APPROVAL：无合格评估，拒绝。
- OFFLINE_EVALUATING→READY_TO_RELEASE：跳过审批，拒绝。
- FAILED→BUILDING 原行覆盖重试：拒绝；必须新 attempt 和 revision。
- CANCELLED／SUPERSEDED→任何执行状态：拒绝。
- 客户端直接写 READY_TO_RELEASE：拒绝。

## 3. PackageRelease 状态机

### 3.1 状态定义

| 状态 | 控制面含义 | 新任务／部署行为 |
|---|---|---|
| PENDING_APPROVAL | 已固定 Artifact／Evaluation／Scope，等待审批 | 不可部署、不可接单 |
| APPROVED | 有效审批和签名已存在 | 可创建首批，但尚不代表已部署 |
| REJECTED | 审批拒绝 | 终态，不可复用原审批 |
| CANARY | 首批正在下发／收敛 | 仅当前批 ready Assignment 可按门禁接单 |
| ONLINE_EVALUATING | 当前批 ready，等待在线样本和观察窗 | 不自动扩量 |
| ROLLOUT | 后续批次正在执行 | 只推进已授权批次 |
| ACTIVE | 所有必需目标 ready 且门禁通过 | 按 Assignment 正常接单 |
| PAUSED | 操作者、失败、drift、审批／评估失效等阻断 | 不创建新批次，不允许相关新接单，RUNNING 不终止 |
| SUPERSEDED | 被其他正常／rollback Release 替代 | 不再新接单，历史保留 |
| FAILED | 不可继续的发布执行失败 | 不推进；恢复通过新操作或 rollback Release |
| CANCELLED | 首批前取消 | 终态，历史保留 |

`pausedFrom` 保存暂停前状态；`blockingReasons` 是可追加的结构化列表，不用单个 lastError 覆盖全部原因。

### 3.2 合法流转表

| 当前状态 | 事件及必要条件 | 下一状态 | 关键副作用 |
|---|---|---|---|
| PENDING_APPROVAL | 有效 ApprovalRound 全部决策通过并签名 | APPROVED | Decision／Signature／Audit／Outbox 原子写 |
| PENDING_APPROVAL | 有效拒绝决策 | REJECTED | 拒绝原因必需 |
| PENDING_APPROVAL／APPROVED | 首批前 cancel 且策略允许 | CANCELLED | 无 Assignment 副作用 |
| APPROVED | start-canary 重验通过，首批目标冻结 | CANARY | Batch／Target／Assignment Desired |
| CANARY | 当前批全部必需目标 ready | ONLINE_EVALUATING | 开启在线窗口，不代表 gate passed |
| CANARY | pause 或默认阻断失败 | PAUSED | pausedFrom=CANARY，停止新接单 |
| CANARY | 不可恢复错误 | FAILED | 记录目标范围 |
| ONLINE_EVALUATING | 样本足够、观察窗完成、gate passed，下一批存在 | ROLLOUT | 允许后续批次，不直接改全部 ready |
| ONLINE_EVALUATING | 样本足够、gate passed，无下一批且全部目标 ready | ACTIVE | 记录激活证据 |
| ONLINE_EVALUATING | gate failed／insufficient_evidence／pause／drift | PAUSED | 阻断下一批，保留在线证据 |
| ROLLOUT | 当前批 ready 且在线门禁通过，仍有下一批 | ROLLOUT | 新 Batch revision；禁止递归无审计跳转 |
| ROLLOUT | 所有批次完成且全部必需目标 ready | ACTIVE | Release 与 Assignment 证据一致 |
| ROLLOUT | pause／批次失败／门禁失败／drift | PAUSED | pausedFrom=ROLLOUT，阻止下一批 |
| CANARY／ONLINE_EVALUATING／ROLLOUT／ACTIVE | 操作者或系统 pause | PAUSED | 新 revision，保存原因 |
| PAUSED | resume 全量重验通过 | pausedFrom 对应的合法执行状态 | 新 revision；必要时重建在线窗口 |
| PAUSED | 不可恢复错误 | FAILED | 保留 blockingReasons |
| ACTIVE | 新正常／rollback Release 满足替代条件 | SUPERSEDED | 停止旧 Release 新接单 |
| PAUSED／FAILED | rollback Release 满足替代条件 | SUPERSEDED | 记录 rollback 关系 |
| APPROVED／CANARY／ONLINE_EVALUATING／ROLLOUT／ACTIVE／PAUSED | 新 Release 明确替代且策略允许 | SUPERSEDED | 不删除历史 |

### 3.3 非法流转表

| 请求 | 结果 | 原因 |
|---|---|---|
| PENDING_APPROVAL→CANARY | 409 `RELEASE_STATE_CONFLICT` | 未审批 |
| APPROVED→ACTIVE | 409 | 无批次和 Observed ready |
| CANARY→ROLLOUT | 409 | 缺在线 Gate 或当前批证据 |
| ONLINE_EVALUATING→ROLLOUT，样本不足 | 422 `INSUFFICIENT_EVIDENCE` | 样本不足不得视为通过 |
| ROLLOUT→ACTIVE，仍有 pending／failed 必需目标 | 409 `ASSIGNMENT_NOT_READY` | 目标未收敛 |
| PAUSED→pausedFrom，审批过期 | 409 `APPROVAL_STALE` | 恢复不得跳过审批 |
| PAUSED→pausedFrom，Artifact／dataset／gate／runtime 变化 | 409 `EVALUATION_STALE` | 旧评估不适用 |
| REJECTED→APPROVED | 409 | 必须新 Release／轮次，不能覆盖拒绝历史 |
| SUPERSEDED→ACTIVE | 409 | 历史 Release 不原地复活；回滚用新 Release |
| 任意状态→任意状态，仅修改 DB status | 拒绝 | 必须命令、revision、条件和审计 |

## 4. 命令、revision 与并发

### 4.1 通用命令协议

所有 transition 请求包含：

```json
{
  "operationId": "服务端生成或幂等返回",
  "expectedRevision": 7,
  "idempotencyKey": "由请求头映射",
  "reason": "危险操作必填",
  "requestHash": "服务端按 canonical 请求体计算"
}
```

实际 API 的 operationId 和 idempotencyKey 分别由响应和请求头承载，上例只表达语义。服务端执行：

1. 认证和对象级 PDP；
2. 查 Release 当前 status／revision 和有效 ApprovalRound；
3. 查重 Idempotency-Key＋requestHash；
4. 在事务中以 id＋revision＋合法前态条件 UPDATE；
5. 写 ReleaseOperation、必要的 Batch／Target、Outbox 和 Audit；
6. 返回新 revision 和 operationId；节点收敛由后续 Observed 完成。

### 4.2 竞态处理

| 竞态 | 权威结果 |
|---|---|
| 两个相同 start-canary，键和请求体相同 | 返回首次 operation／当前状态，不创建第二批 |
| 相同键、不同请求体 | 409 `IDEMPOTENCY_PAYLOAD_MISMATCH` |
| 两个 rollout 使用同一 revision | 只有一个条件 UPDATE 成功，另一个 409 并重新读取 |
| pause 与 rollout 同时到达 | DB revision 决定线性顺序；若 pause 先成功，rollout 409；若 rollout 先受理，pause 后续必须阻止尚未开始的新批并记录已受理范围 |
| resume 与 rollback 同时到达 | rollback 创建新 Release；旧 Release resume 在替代关系／revision 检查下失败或保持 PAUSED，不得复活 |
| 重复 heartbeat／Observed | 按 assignment revision／observedAt＋事件 ID 幂等投影，旧事件不能覆盖新状态 |
| 审批通过与 cancel 同时到达 | 同一 Release revision 线性化；后续命令看到终态后 409 |
| 密钥轮换与审批签名同时到达 | 以签名时有效 key 和信任策略决定；审计 keyId，不允许部分写签名 |

“暂停已返回成功”必须表示控制面不再创建新批；已在途节点命令可能仍有回执，UI 要展示其最终 Observed，不得删除。

## 5. 目标解析与批次状态

### 5.1 目标选择器

approvedScope 和 selector 可包含 tenant 内 factoryId、roleId、nodeLabels、runtimeLabels、runtimeInstanceIds、比例和能力约束。解析顺序：

1. 以 approvedScope 为硬上限；
2. 过滤租户、角色、Runtime 类型和权限；
3. 解析为 Assignment 集，而非只解析“在线节点”；
4. 写入 candidateAssignmentIds 与 candidateSnapshotDigest；按确定性散列选择 targetAssignmentIds，并保存 plannedTargetCount、cumulativeTargetBps 与 onlineGateVersionId/onlineGateDigest；
5. 无目标返回 422 `EMPTY_RELEASE_SCOPE`，不创建空成功批次。

### 5.2 ReleaseBatch 状态

| 状态 | 进入条件 | 退出条件 |
|---|---|---|
| PLANNED | 目标已冻结，尚未下发 | start 后 DISPATCHING；取消后 CANCELLED |
| DISPATCHING | Assignment Desired 正在写入 | 全部命令受理后 CONVERGING；错误则 BLOCKED |
| CONVERGING | 等待 Assignment Observed ready | 全部 ready→EVALUATING；默认失败／超时→BLOCKED |
| EVALUATING | 在线窗口进行中 | passed→SUCCEEDED；failed／样本不足→BLOCKED |
| SUCCEEDED | 当前批目标和门禁全部合格 | 允许 Release 计算下一批 |
| BLOCKED | 失败、drift、样本不足或门禁阻断 | 不得直接下一批；修复后新 attempt／操作 |
| CANCELLED | 首批前或未下发时取消 | 终态 |

目标结果至少分 READY、PENDING、DRIFT、FAILED、OFFLINE、NOT_ACCEPTING。失败范围由 assignmentId、runtimeInstanceId、artifactId／digest、errorCode 和 observedAt 明确。

## 6. 在线门禁与失败阻断

### 6.1 在线窗口

OnlineEvaluationWindow 固定 packageReleaseId、batchNo、candidateSnapshotDigest、approvedScope 子集、onlineGateVersionId/onlineGateDigest、minSampleSize、observationWindowSeconds、startedAt、sampleCount、evaluationRunId/evaluationBindingDigest 和 decision。metricsRef 指向独立证据服务，不是 ReleaseBatch 字段。

| decision | 含义 | 是否可扩量 |
|---|---|---|
| passed | 样本、观察窗和全部硬门禁满足 | 是，仍需并发重验 |
| failed | 指标或硬门禁不满足 | 否 |
| insufficient_evidence | 样本不足、观察窗不完整或数据质量不足 | 否 |
| stale | gate／scope／Artifact 绑定已不适用 | 否 |
| pending | 尚未得出结果 | 否 |

### 6.2 默认阻断策略

- 任一必需目标激活失败、digest 不符、签名失败、依赖未就绪或 drift：当前批 BLOCKED，Release PAUSED。
- 样本不足不是失败通过，也不是自动无限等待；达到策略时限后保持 PAUSED／BLOCKED，等待人工决定继续观察或回滚。
- 已成功目标保留真实 Artifact；失败目标保留旧版或明确 offline 状态，不能由控制面统一写成成功。
- 若 Human 未来允许有限失败容忍，必须在 approvalPolicy／approvedScope 中预先批准，并仍记录所有失败目标；本设计默认零失败容忍。

## 7. 暂停与恢复门禁

### 7.1 暂停

暂停原因建议枚举：OPERATOR、BATCH_FAILED、ONLINE_GATE_FAILED、INSUFFICIENT_EVIDENCE、OBSERVED_DRIFT、APPROVAL_STALE、EVALUATION_STALE、SIGNATURE_TRUST_CHANGED、RUNTIME_UNHEALTHY。

暂停原子动作：

1. Release revision+1，status=PAUSED，记录 pausedFrom 和 reason；
2. 阻止新 Batch 和新 Assignment 扩散；
3. 将相关 Assignment Desired acceptNewTasks 设置为 false，Fleet 接单门禁同时检查 Release PAUSED；
4. 已 RUNNING TaskRun 继续，已 COMPLETED／FAILED 不变；
5. 写在途 Operation 和 Outbox，UI 继续接收真实 Observed。

### 7.2 恢复

恢复前必须全部通过：

- Release payload 未变，ApprovalRound 未过期且 approver 仍有效；
- 签名 key 当前受信；
- EvaluationRun applicability=CURRENT；
- 当前目标和下一批仍在 approvedScope；
- Fleet 心跳、能力、依赖、容量和 Observed digest 合格；
- 原 blockingReasons 已解决或形成新的受控操作；
- 在线窗口仍有效，否则新建窗口，不能沿用旧 passed。

恢复只回到 pausedFrom 对应的合法状态；若 pausedFrom 已因替代关系不可用，保持 PAUSED 并要求 rollback／新 Release。

## 8. 回滚状态机

### 8.1 创建与审批

1. 对 source Release 发起 rollback 不直接改变其 status，先创建新 rollback Release(PENDING_APPROVAL)。
2. rollback Release 固定 targetReleaseId 的 Artifact，但使用新的 releaseId、approvedScope、风险、审批轮次和签名。
3. 目标历史 Release 只能提供 Artifact／评估血缘，不能提供“自动已审批”结论。
4. 紧急回滚是否缩短审批由 Human／SEC 决定；即使简化，也必须有独立 rollback 记录和事后审计。

### 8.2 回滚执行

rollback Release 复用正常状态机：APPROVED→CANARY→ONLINE_EVALUATING→ROLLOUT→ACTIVE。是否可按审批策略跳过非必要在线阶段必须显式记录，不能默认跳过兼容和 Observed ready。

source Release 在回滚开始时进入 PAUSED（若在执行中），阻止新批；只有 rollback 达到策略规定的收敛条件后才 SUPERSEDED。rollback 自身失败时：

- source 不自动恢复 ACTIVE；
- 各 Assignment 保持最后真实 Observed；
- UI 展示 source／rollback 两个 Release 的阻断状态；
- 由操作者选择修复、另一个 rollback 或受控恢复。

### 8.3 TaskRun 与外部副作用

| 对象 | 回滚时 | 回滚后 |
|---|---|---|
| 旧 RUNNING TaskRun | 不修改固定 Release／Artifact／Runtime，不强制重派 | 按原运行链完成或失败，证据保留 |
| 旧 PENDING TaskRun | Assignment 切换后与原 Release 不一致 | 派发时失败关闭并记录结构化原因；不隐式改派 |
| 新 TaskRun | 等 rollback Assignment ready | 固定 rollback Release／Artifact |
| 外部已写入 | 不撤销、不重放 | 独立补偿审批和 businessReceipt |

## 9. 审批失效与状态联动

| 触发 | Release 尚未部署 | Release 执行中／PAUSED | 节点已运行 |
|---|---|---|---|
| ApprovalRound 过期 | 阻止 start-canary | 进入／保持 PAUSED，阻止 resume 和新批 | 是否停止既有 RUNNING 由 SEC 策略决定，默认不强杀 |
| Artifact／评估绑定变化 | 原 Release 不可发布，创建新 Release | PAUSED＋EVALUATION_STALE | 不篡改节点实际 Artifact，使用新 Release 切换 |
| approvedScope 改变 | 原 Release 不可改，创建新 Release | 超出原范围的目标立即停止扩散 | 不自动撤销已发生外部业务 |
| policy／风险改变 | 新审批轮次或新 Release | PAUSED＋APPROVAL_STALE | 按策略决定既有任务 |
| key 撤销 | 阻止新下发 | PAUSED＋SIGNATURE_TRUST_CHANGED | 节点按信任策略拒绝新激活；不伪造 digest |

失效事件只改变后续可用性和控制面阻断，不修改历史审批“当时发生了什么”。

## 10. 持久化与事件保证

- 每次状态变化必须同时写 revision、Operation、Audit；需要外部副作用时写 Outbox。
- Projector 根据 Assignment Observed 更新 ReleaseTarget，不直接由 Node 写 PackageRelease。
- 所有消费者按 eventId 幂等、按 aggregate revision 排序；无法排序时进入异常投影并阻断推进。
- DB 提交后才发布事件；事件重试不重复创建 Assignment／Batch。
- 状态修复不能使用无审计 SQL 直接改 status；必须用受控 repair 命令记录前后值和证据。

## 11. 状态覆盖验收映射

| 场景 | 必须验证 | 证据级别 |
|---|---|---|
| 正常准备链 | Workflow 各态、Artifact／Evaluation／Release 血缘 | E0＋E1 |
| 非法跳转 | PENDING→CANARY、APPROVED→ACTIVE 等结构化拒绝 | E0＋E1 |
| 重复命令 | 同键同体重放返回原 operation，不同体 409 | E0＋E1 |
| 并发 | pause／rollout、resume／rollback、双审批线性化 | E1；真实节点竞态 E2 |
| 灰度失败 | 部分目标 FAILED／DRIFT，成功失败范围清晰，下一批阻断 | E2（两个以上真实 DSH） |
| 样本不足 | insufficient_evidence，不得扩量 | E1；真实在线分桶 E2 |
| 暂停恢复 | 不接新任务、不杀 RUNNING、恢复全量重验 | E1＋E2 |
| 审批失效 | Artifact／dataset／gate／runtime／scope／policy／过期 | E0＋E1 |
| 回滚 | 新 rollback Release、旧 RUNNING 不变、旧 PENDING 失败关闭、新任务回滚版 | E1＋E2 |
| 激活失败 | 旧版继续运行、结构化错误、节点不伪报 ready | E2 |
| 生产故障／长期 | 企业信任、生产节点、长期 soak | E3；未满足则 `NOT RUN` |

详细步骤、证据和回滚见[acceptance-plan.md](./acceptance-plan.md)。

## 12. 逐行转换协议（规范修订，优先于 §§2–3 简表）

每个转换都先校验 Principal 和 Action，再以 expectedRevision 条件更新。表中事务写入在同一 RBR 数据库中原子提交；若权威 SEC/Fleet/EVA 是独立服务，则使用命令/receipt + transactional outbox，绝不把跨服务网络调用假装成 SQL 原子事务。事件为领域 Outbox 事件；拒绝也追加 AuditEvent，且不改业务状态。恢复始终从数据库对象、唯一键、Outbox 和服务权威 receipt 对账，不能仅依赖 worker 内存。

### 12.1 ReleaseWorkflow

| 当前→下一状态／命令 | 前置和 actor / 权限 | 守卫 | 原子写入与事件 | 非法／并发行为 | 恢复 |
|---|---|---|---|---|---|
| DRAFT→VALIDATING / validate-build | 已登录 Builder；rbr.workflow.validate；tenant 与 RolePackage 可读、可 build | If-Match 命中；RolePackage 不可变且 packageDigest 重算一致；有效幂等键 | Workflow revision+1、状态、operation、audit、BuildJob request、outbox；发布 workflow.validating | 无权限 403；revision 错 409；重复同键同 requestHash 返回首 operation | worker 根据 BuildJob/Outbox lease 重试；无 Job 的 dangling 状态由 reconciler 标 FAILED_INTERNAL，不伪造 BUILDING |
| VALIDATING→BUILDING / validation-pass | Build worker 服务 Principal；rbr.artifact.build | AST 精确闭包与当前使用权限复核通过；兼容矩阵版本固定；依赖快照 digest 一致；无秘密 | BuildJob=QUEUED/BUILDING、compiler/runtime/input digest、attempt；Workflow revision CAS；outbox build.requested | 客户端不可直接调用此转换；一个 workflow 同时最多一个 active attempt，唯一索引拒绝双建 | 超时 Job 由租约过期 worker 接管；attempt 增加，旧 attempt 保留 |
| VALIDATING→FAILED / validation-fail | 校验 worker；同上 Action | 任一闭包、授权、兼容、秘密或 canonical 校验失败 | Workflow errorCode/reason、BuildJob validation result、Audit、workflow.failed | 不能把 4xx 校验失败重标可重试；无部分 RolePackage/Artifact | 仅修复输入后创建新的 workflow revision 或新 Workflow |
| BUILDING→OFFLINE_EVALUATING / build-success | Build worker；service identity | 每文件 objectDigest 与对象存储回读相符；manifest 和完整 contentDigest 复算一致；secret scan PASS | 不可变 Artifact/Manifest/files、Workflow artifactId+digest、Evaluation request、Outbox、Audit；workflow.artifact.created | 任一文件缺失或不同即 FAILED；相同 build input 的并发产物仅一个 canonical result，其余比较记录 | 失败上传先清点引用；孤儿对象待保留策略清理，不注册为 Artifact |
| BUILDING→FAILED / build-failure | Build worker | 终态失败且非临时 lease timeout | BuildJob FAILED、Workflow failed、日志脱敏引用、Audit/Event | 客户端不得提交“成功” | 可重试失败用新 attempt，不覆盖失败 attempt；超时从 Job lease 恢复 |
| OFFLINE_EVALUATING→AWAITING_APPROVAL / evaluation-pass | Workflow service；候选 `rbr.approval.create` | EvaluationRun `status=COMPLETED && gateDecision=PASSED && applicability=CURRENT`，且 final artifact/contentDigest、dataset/gate/runtime/baseline 绑定完全匹配；risk policy 允许；SEC 可创建 request | 一个事务创建 PackageRelease=PENDING_APPROVAL、ApprovalRound、唯一 SEC request correlation/outbox、Workflow revision+1、Audit | FAILED/INCONCLUSIVE/STALE 不得建可审批 Release；重复请求由 idempotency 返回同一 release | SEC request 未确认时保持 APPROVAL_REQUEST_PENDING，不显示 SEC PENDING；reconciler 用 correlation ID 查询 |
| OFFLINE_EVALUATING→FAILED / evaluation-fail-or-stale | Evaluation worker/service | evaluation 未通过、失败、过期或 binding 不匹配 | Workflow error/evaluationRunId、Audit/Event | 禁止旧评估复用到新 Artifact | 修复后创建新 EvaluationRun；绑定输入改变需重新评估 |
| 任意可取消准备态→CANCELLED / cancel | Workflow owner；rbr.workflow.cancel | 尚未创建已消费审批的发布副作用；If-Match | Workflow state/revision、取消 operation、Audit/Event；向未执行 Job 发 cancel outbox | 已有不可撤销外部执行时拒绝或改用 PackageRelease pause；重复取消幂等 | reconciler 确认 worker 停止；Artifact 若已建仍保留历史 |
| FAILED→VALIDATING / retry | Workflow owner；validate-build | 明确 retryable code；审批/输入仍当前；新 expectedRevision 和新 attempt key | 新 attempt、retryOf、operation、审计和 Outbox；不覆盖失败记录 | 同一 attempt 不可被并发重开；非 retryable 返回 409 | worker lease 机制恢复；最大 attempts 待运维策略定义，未定前不做无限自动重试 |
| 非终态→SUPERSEDED / replace | Builder；rbr.workflow.replace | 新 Workflow 创建成功且引用同一或新 RolePackage；旧 Workflow 无已消费执行 | old supersededBy、revision、Audit/Event | 不能把已发布 Release 作为“被替代的准备工作流”隐藏 | 对账由 workflow ID 关系恢复；历史只读 |

### 12.2 PackageRelease 与批次

| 当前→下一状态／命令 | 前置和 actor / 权限 | 守卫 | 原子写入与事件 | 非法／并发行为 | 恢复 |
|---|---|---|---|---|---|
| PENDING_APPROVAL→APPROVED / SEC consume receipt | SEC ActionExecution receipt；RBR service 不接受客户端 approverId | SEC request/round/release/tenant/payloadHash 完全匹配；nonce 原子消费成功；Evaluation 仍适用；角色分离 | RBR 投影 Decision/ActionExecution IDs、signature ref、release revision、Audit/Event | SEC 仅 APPROVED 而无 consume receipt 不足以启动；重放返回既有 receipt 不二次签名/副作用 | outbox 重放按 correlation ID 拉取同 receipt；未知结果显示 CONSUME_PENDING |
| PENDING_APPROVAL→REJECTED / SEC deny | SEC Decision receipt | 当前 ApprovalRound 匹配；denial reason 来自 SEC | Decision ID、reasonCode、release revision、Audit/Event | 客户端不能自行写拒绝；拒绝后不可复用旧 round | 重新申请需新 Release/ApprovalRound/payloadHash |
| PENDING_APPROVAL→PAUSED / approval stale or revoke | SEC revoke 或 service revalidation | payload/evaluation/key/scope 改变或审批失效 | blockingReasons、revision、Audit/Event；撤销尚未执行的 outbox | 不允许先 start 再补审；start 与 revoke 竞态由锁/序列版本决定先后，失败方返回 409 | 重新冻结和审批；不可清除 stale reason 手工恢复 |
| APPROVED→CANARY / start | Release Operator；rbr.release.start | Human 数值策略齐全并核准；approvedScope 精确冻结；全候选资格快照完整；onlineGateVersionId/Digest、signature/key/evaluation 有效；Assignment 兼容；无活动批次 | 按 PackageRelease 行锁 + CAS 创建 batchNo=1、Schema `releaseBatch` 和 ReleaseTarget、Fleet Desired Outbox、revision、Audit/Event | 直接 APPROVED→ACTIVE 非法；`UNIQUE(tenantId, packageReleaseId, batchNo)` 仅允许一个首批；未决 null policy 返回 409 POLICY_INCOMPLETE | Outbox dispatcher 可重放；Fleet receipt 按 operation ID 去重 |
| CANARY→ONLINE_EVALUATING / targets-converged | Fleet receipt；service projection | 批次内全部强制目标 ready；Desired=Observed artifact/digest/epoch 一致；新鲜度和健康满足冻结规则 | Target projection/ready snapshot、batch transition、evaluation window start、revision、Audit/Event | 单个 Target ready 不能将批次标 ready；旧 sequence receipt 拒绝 | Fleet reconciler 重新读取 Assignment 和 Observed；超过新鲜度暂停 |
| CANARY→PAUSED / target-failure-or-drift | Fleet receipt 或 operator；rbr.release.pause | 任意强制目标失败、digest drift、健康/能力丢失、未知回执或 operator pause | target attempt/error、ReleaseBatch.status=BLOCKED、onlineDecision=FAILED、Release blockingReasons、revision、Audit/Event；目标部分成功由 ReleaseTarget 集合导出；禁止下批 Outbox | 不能将部分成功标 ACTIVE；失败 receipt 竞态由 Assignment generation 和 release revision 判序 | 只重试失败 target 或显式 rollback；新批次被锁阻断 |
| ONLINE_EVALUATING→ROLLOUT / gate-pass-and-advance | Release Operator / gate worker；rbr.rollout.advance | min samples、完整观察窗、在线 EvaluationRun `status=COMPLETED && gateDecision=PASSED && applicability=CURRENT`、失败数/率低于已批准阈值，策略/payload仍有效、目标当前 ready | 在一事务锁 release 并写下一批序号、冻结目标、Fleet Desired outbox、在线 evaluation ID、revision、Audit/Event | 任何门槛 null、样本不足、双 advance、stale scope、失败达到门限均拒绝且不创建 batch；双 advance 唯一键/CAS 使一个成功 | worker 重启重放 operation；重新取样必须用新窗口和新 EvaluationRun，不能复用过期 PASS |
| ONLINE_EVALUATING→PAUSED / gate-fail-or-insufficient | Gate service / operator；pause permission | gate FAIL、样本源故障、观察超时或 Failure threshold 命中 | gate result、window/sample counters、blockingReasons、Audit/Event | 样本不足不能当 PASS；客户端不能改计数 | 明确 repair/retry policy 后新 attempt+新窗口；未决策略保持 fail-closed |
| ROLLOUT→ONLINE_EVALUATING / next-batch-converged | Fleet receipt | 当前批全部 required targets ready，Observed fresh，scope 内无新增目标 | Target receipt、batch completed、next observation window、revision/Event | 失败/部分收敛转 PAUSED；不可跳过观察窗口 | Fleet reconciler 重算；旧回执按 epoch 拒绝 |
| ONLINE_EVALUATING→ACTIVE / final-gate-pass | Gate worker；rbr.rollout.advance | 所有累计目标收敛、最后观察窗内在线 EvaluationRun `status=COMPLETED && gateDecision=PASSED && applicability=CURRENT`、审批/签名仍有效、Assignment ready set 等于冻结 required set | Release ACTIVE、completion evidence/scope digest、revision、Audit/Event | 未达到 10000 bps、遗漏 Target、policy 改变、Assignment 不 ready 均非法 | 重新对账；发现 drift 由 ACTIVE→PAUSED，不得保留假 ACTIVE |
| 任一非终态→PAUSED / explicit pause | Release Operator；rbr.release.pause | If-Match；主体有 release.manage；理由必填 | Release rev、pauseReason、acceptNewTasks policy projection/outbox、Audit/Event | 不能改动 RUNNING TaskRun；无权限 403；重复同理由同键幂等 | 按 §12.4 恢复，先汇总 Fleet receipts |
| PAUSED→上一个安全推进态 / resume | Release Operator；rbr.release.resume | 再验证 SEC request/decision/signature/key、Evaluation binding、scope/policy、target compat、Desired/Observed、drift、在线 Gate | resume assessment、new revision、Audit/Event；仅当全部通过才发新 Outbox | 任一 stale/unknown 保持 PAUSED；resume 不可直接跳至 ACTIVE | 保留 blockers 逐项清除，再用新 revision 重试；并发 pause/resume CAS |
| FAILED→新 PackageRelease(PENDING_APPROVAL, operationKind=ROLLBACK) / create rollback | Release Operator；rbr.release.rollback + SEC approval | target 历史 Release/artifact 完整签名且 Runtime/OS/capability/asset 兼容；新 scope 受控；新 Evaluation applicability；新 payload 和 SEC request | 新 rollback Release、source/target links、独立 ApprovalRound、operation/Audit/Event | 目标不兼容、签名撤销、范围扩大未审批、存在 active rollback pair 返回结构化错误 | 按新 rollback id 恢复审批/批次；不复用旧 Release ID |
| 任一失败/暂停 Release→新 PackageRelease(PENDING_APPROVAL, operationKind=ROLLBACK) | 同上 | 与上一行相同且明确 source 版本 | 源状态保留；新目标 Release 独立开始 | 禁止原地将 source 改成旧版本 digest | rollback 状态对账以新 Release 及 Assignment 为准 |
| 新 rollback Release 经 APPROVED→CANARY→ONLINE_EVALUATING/ROLLOUT→ACTIVE | Release Operator + Fleet receipts | 新审批消费完成；目标批次 Desired/Observed 收敛；全部 Required Assignment.ready | Target attempts、Fleet Desired、observed projection、最终 Release ACTIVE、source SUPERSEDED、Audit/Event | 不收敛时 rollback PAUSED，source 不可先恢复接单；旧 epoch 不能覆盖新目标 | 用 Fleet generation/receipt 对账；重新 retry 失败目标或再创建新 rollback |
| 任意有副作用状态→SUPERSEDED | Release service | 另一已批准 Release 已收敛且所有 required Assignment 切换；幂等操作完成 | supersededByReleaseId、revision、Audit/Event | 不得仅因新 Release 创建就 supersede；还有 Assignment 指向旧 Desired 时拒绝 | 重新计算目标集合并收敛后重试 |

### 12.3 状态与权限决策点

- API Permission Check Point 为 RBR route pre-handler；Resource/tenant/target scope 在 service mutation 前再次检查，DB 约束保护 tenant foreign key 与唯一键。
- SEC action consumption 和 approvals 在 SEC PEP 执行；RBR 仅能请求消费并验证 SEC receipt。
- Fleet PEP 是 Assignment Desired/Observed 与 ready 的唯一权威；RBR 不能写 ready，只提交发布意图。
- 非法状态边返回 409 ILLEGAL_STATE_TRANSITION；policy 未齐返回 409 POLICY_INCOMPLETE；无权 403 AUTHORIZATION_DENIED；scope 冲突 409 APPROVED_SCOPE_MISMATCH；过期/变更返回 APPROVAL_STALE；所有拒绝写安全审计，不泄露其他租户资源存在性。
- 所有查询显示 server-owned revision、updatedAt、lastEventId、staleReasons 和 blockers；客户端不提供可直接持久化状态字段。

### 12.4 批次边界与 Human 决策值

批次目标快照、累计 bps、最小样本、观察窗、失败阈值、失败率分母、attempt 去重、可重试类别和 PAUSED Desired 策略在 package release 前进入 approvedScope/payloadHash。任一字段未决或改变，都不能由开发默认值填充。详细算法及 Human 决策卡见 architecture-design-package.md §19.1–19.4。测试夹具中允许使用明确标记的微型数值，但其结果仅属 DESIGN-E0。

### 12.5 幂等作用域与线性化

共享唯一操作键为 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段；`actor_kind` 为 SEC canonical Principal kind（human/node/service/runtime），`route_template` 使用参数占位的规范路由。canonical requestHash 是另存的载荷指纹，不属于唯一键；共享跨域 vectors 未提供前，canonical bytes 保持待 SEC/Manager 决定。相同六段键和相同哈希返回首 operation（处理中返回同一 operation ID 和 retry-after）；同键不同哈希返回 409 IDEMPOTENCY_PAYLOAD_MISMATCH。两个不同键同时修改相同 Release revision 时只有一个 CAS 成功，另一请求返回 409 REVISION_CONFLICT。进程崩溃后按 DB operation/outbox/SEC/Fleet receipt 恢复，不能靠内存锁判断执行结果。
