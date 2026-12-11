# EAAGP-002 验收计划

- 状态：`proposed`，供后续实现任务执行；不是验收报告
- 需求：[REQ-RBR-001～008](../../../docs/requirements/REQ-RBR-role-build-release.md)
- 设计：[架构设计包](./architecture-design-package.md)、[发布状态机](./release-state-machine.md)
- 当前生产系统和 E1～E3 用例均为 `NOT RUN`；本轮只执行 DESIGN-E0 Schema 与参考模型脚本，不是本验收计划的系统验收

## 1. 验收原则与证据分级

| 级别 | 环境 | 可证明 | 不可证明 |
|---|---|---|---|
| E0 | 静态检查、单元测试、固定夹具、状态表和 canonicalization | 算法、校验、状态转移、签名函数等局部正确性 | 真实 DB／API／节点／业务质量 |
| E1 | 隔离 PostgreSQL、API、浏览器、测试对象存储、测试 CA | 数据约束、并发、权限、Migration、UI 和集成契约 | 真实 DSH／模型／企业生产 |
| E2 | 真实 DSH、真实模型、两个以上真实节点（多节点用例） | 验签、下载、激活、Observed、真实 TaskRun、灰度和回滚 | 企业 CA／微信、生产故障和长期运行 |
| E3 | 企业 CA／企业微信、生产节点、真实故障和长期 soak | 生产准入、企业集成和长期稳定性 | 未执行前一律不得声明 |

测试 CA、模拟 Provider、固定模型或单节点结果必须标注，证据不得升级。历史记录只能作为背景，后续验收必须产生当次 runId、环境、对象 ID、日志和结果。

## 2. 准入、角色与退出门禁

### 2.1 准入条件

- 对应 ADR／契约已 accepted，Human 已审批实施 Task Order；
- AST／SEC／EVA／Fleet／Runtime 依赖版本固定，测试环境隔离；
- Migration 可重复执行并有备份／回退方案；
- 测试签名密钥、数据集、模型、节点和业务系统身份明确；
- 禁止在 E0／E1 环境使用真实企业秘密或生产写入。

### 2.2 分层责任

1. Developer B 完成自测和 Task Completion Report，不自行宣布 QA 通过。
2. QA 独立复现正常、异常、越权、并发、Migration 和浏览器用例。
3. Manager 验证跨域契约、共享文件、集成分支和回滚。
4. Human 验收业务灰度策略、紧急回滚、证据保留和生产范围。
5. E3 由企业生产环境 Owner 与安全／运维共同签署；没有签署即为未验收。

### 2.3 退出门禁

- REQ-RBR-001～008 和 AC-06～16 的计划用例有结果和证据；
- P0 异常、越权、篡改和失败关闭无未解决项；
- 多节点灰度和完整回滚必须有 E2，不得以 E1 代替；
- 所有 NOT RUN／环境缺失明确保留，不用“理论可覆盖”关闭；
- 回滚演练和外部业务补偿边界有独立结论。

## 3. REQ-RBR-001／002：岗位与岗位包

| 用例 | 级别 | 前置与步骤 | 预期结果 | 必须证据 |
|---|---|---|---|---|
| RBR-001-N01 完整编辑 | E0＋E1 | 创建含职责、IO、编排、权限、上下文、模型、配额、评测、验收的定义并读取 | 全字段持久化，revision=1，actor／tenant 正确 | API 响应、DB 行、审计 |
| RBR-001-C01 revision 冲突 | E0＋E1 | 两客户端读同 revision 后分别 PUT | 首个成功；第二个 409 `REVISION_CONFLICT`，不覆盖 | 两请求、当前 revision、DB 前后值 |
| RBR-001-I01 冻结后编辑 | E0＋E1 | 冻结 RolePackage 后更新 RoleDefinition | 旧包内容／digest／闭包不变，新 definition revision 增加 | 两对象快照和 digest |
| RBR-001-A01 编辑越权 | E1 | 非 Editor、跨租户、无对象权限分别 PUT／freeze | 401／403，无数据变化，authzDecisionId 可追 | 响应、审计、DB 不变 |
| RBR-002-N01 完整冻结 | E0＋E1 | 冻结精确资产、传递依赖、知识快照、策略和 Runtime 范围 | 服务端生成闭包、dependencyDigest、packageDigest | 闭包快照、canonical payload |
| RBR-002-X01 latest | E0＋E1 | 根或传递依赖使用 latest／stable | 422 `ASSET_VERSION_NOT_EXACT`，无生产包 | 响应、DB 无新增 |
| RBR-002-X02 缺失／不闭合 | E0＋E1 | 缺必需依赖、闭包边不存在、快照缺节点 | 422 `DEPENDENCY_NOT_CLOSED`，无部分包 | AST 结果、错误和审计 |
| RBR-002-X03 deprecated | E1 | 闭包含已废弃版本 | 新生产构建／包被拒绝，历史包只读可追 | 资产状态、拒绝响应 |
| RBR-002-A02 资产越权／跨租户 | E1 | 用户无 Asset 使用 ACL 或闭包含跨租户私有版本 | 403／422 默认拒绝，不泄露私有内容 | PDP 决策、脱敏错误 |
| RBR-002-X04 不兼容 | E0＋E1 | 资产、Compiler、Runtime 或知识格式不兼容 | 422 `INCOMPATIBLE_RUNTIME` 等结构化错误 | 兼容矩阵版本和结果 |
| RBR-002-I02 不可变兜底 | E1 | 对冻结 RolePackage 尝试 ORM／SQL UPDATE／DELETE | DB trigger／约束拒绝，digest 不变 | SQL 错误、审计、快照 |
| RBR-002-D01 digest 完整 | E0 | 分别改 roleRevision、知识、策略、Runtime、闭包、来源 | packageDigest 按契约改变；无语义 key 顺序变化不改变 | canonical 测试向量和 digest |

## 4. REQ-RBR-003／004：构建与 Artifact

| 用例 | 级别 | 前置与步骤 | 预期结果 | 必须证据 |
|---|---|---|---|---|
| RBR-003-N01 重复构建（AC-08） | E0＋E1 | 同 RolePackage／Compiler／Runtime 构建两次 | buildInputDigest、Manifest、逐文件 digest 一致；BuildComparison 可追 | 两 BuildJob、Manifest、比较记录 |
| RBR-003-N02 差异解释 | E0＋E1 | 注入固定时间戳／顺序差异夹具再规范化 | 规范化后一致；真实非确定差异被分类解释 | 差异分类、日志和文件列表 |
| RBR-003-X01 Tool binding | E0＋E1 | Tool 缺 schema.runtimeToolName | 构建失败，无 Artifact | 错误码、BuildJob FAILED |
| RBR-003-X02 兼容矩阵 | E0＋E1 | Compiler／Runtime／Asset 不兼容 | VALIDATING 失败，不进入 BUILDING | 矩阵版本、结构化错误 |
| RBR-003-S01 明文秘密（AC-09） | E0＋E1 | 在输入和不同产物文件放固定测试秘密 | BuildJob FAILED；Artifact 不可发布；日志只含位置／secretRef | 扫描报告、脱敏日志、DB 无 Artifact |
| RBR-003-R01 重试幂等 | E0＋E1 | 同键同体重试、同键不同体、失败后再 retry | 前者返回原 Job；不同体 409；失败 retry 新 attempt 不覆盖 | Operation／BuildJob 血缘 |
| RBR-003-F01 存储故障 | E1 | 模拟上传失败、回读 digest 错、DB 提交失败 | 不出现可发布半成品；孤儿对象可按策略清理 | 存储日志、DB、清理记录 |
| RBR-004-N01 完整 digest | E0＋E1 | 下载 Manifest 和全部文件重算 | objectDigest、manifestDigest、contentDigest 全部一致 | 计算日志、Manifest、对象元数据 |
| RBR-004-X01 文件篡改 | E0＋E1＋E2 | 改单文件但保留原 Manifest／digest | 控制面或节点拒绝激活 | 篡改前后 digest、节点错误 |
| RBR-004-X02 路径逃逸 | E0 | Manifest 含绝对路径、`..`、重复规范化路径 | 构建／下载失败关闭 | 测试向量、错误码 |
| RBR-004-I01 Artifact 不可变 | E1 | SQL／API 修改 Artifact、Manifest 引用或 digest | 约束拒绝；历史来源不变 | DB 错误和审计 |
| RBR-004-S01 签名信任 | E0＋E1＋E2 | 缺签名、payload 篡改、未知／撤销／过期 key | 验证失败，节点不激活 | 签名、keyId、验证日志 |
| RBR-004-S02 密钥轮换 | E1＋E2 | 新 key 发布、节点更新、切换、重叠、撤销 | 同 payloadHash 重签可追；未知旧 key 按策略最终拒绝 | 轮换步骤、两条签名、节点结果 |

## 5. REQ-RBR-005／006：评估、审批与签名

| 用例 | 级别 | 前置与步骤 | 预期结果 | 必须证据 |
|---|---|---|---|---|
| RBR-005-N01 完整评估绑定 | E0＋E1 | 创建含 Artifact／digest／dataset／gate／runtime／baseline 的 Run | bindingDigest 正确，版本对象真实存在，结论分型 | EvaluationRun、Dataset／Gate 版本 |
| RBR-005-X01 Artifact 改后沿用（AC-10） | E0＋E1 | 用旧 evaluationRunId 审批新 Artifact | 409 `EVALUATION_STALE`／ARTIFACT_EVALUATION_REQUIRED | 两 Artifact、旧 Run、拒绝响应 |
| RBR-005-X02 dataset 变化 | E0＋E1 | 保持 Artifact，改 datasetVersion | 旧 Run STALE，不可审批 | staleReasons、审批拒绝 |
| RBR-005-X03 gate 变化 | E0＋E1 | 改 gateVersion 或阈值 | 旧 Run STALE，需重评 | Gate 血缘和拒绝响应 |
| RBR-005-X04 runtime／baseline 变化 | E0＋E1 | 改 runtimeVersion 或 baselineArtifact | 旧 Run STALE，需重评 | bindingDigest 对比 |
| RBR-005-B01 证据边界 | E0＋E1 | 只完成技术检查，查询质量／安全结论 | 技术通过不自动产生质量／安全 passed | Run type、UI 文案、指标来源 |
| RBR-006-N01 正常审批 | E1 | 合格 Evaluation 后创建 Release／Round，合法审批人决策 | payloadHash 固定；Decision／Signature／APPROVED 原子 | Round、Decision、Signature、Audit |
| RBR-006-A01 自批／职责分离 | E1 | 提交者、构建者或被策略禁止者审批 | 403／409 `APPROVER_CONFLICT`，无签名 | principal、policy、PDP 决策 |
| RBR-006-A02 双人审批 | E1 | 第一人批准、重复第一人、第二合格人批准 | 未达人数不 APPROVED；重复不计数；满足后才签名 | 两 Decision、requiredDecisions |
| RBR-006-X01 拒绝原因 | E1 | 无原因拒绝、有原因拒绝 | 前者 422；后者 REJECTED 且不可原地复活 | 请求、Release／Round 状态 |
| RBR-006-X02 过期／撤权 | E1 | expiresAt 后部署，或审批人撤权后 resume | 409 `APPROVAL_STALE`，需新轮次 | 时间／撤权事实、拒绝响应 |
| RBR-006-X03 scope 改变（AC-11） | E0＋E1 | 批准后进行 API／DB 直接扩大或缩小 scope | 签名内容不可改；新 Release 必须新审批，旧 Round STALE／SUPERSEDED | 两 Release、scope、payloadHash |
| RBR-006-X04 policy／risk 改变 | E0＋E1 | 改 approvalPolicyVersion 或风险 | 旧审批失效，按设计新轮次／Release | 失效原因和新轮次 |
| RBR-006-S01 digest 篡改（AC-12） | E0＋E1＋E2 | 审批后篡改 Release digest／payloadHash | 签名失败，节点拒绝激活 | 签名验证、节点结构化错误 |
| RBR-006-C01 审批／cancel 并发 | E1 | 同 revision 并发 approve 和 cancel | 只有一个合法线性结果，无半签名状态 | 事务日志、最终状态、两响应 |
| RBR-006-I01 旧 API 安全 | E1 | 旧 approve 传不同 approverId | 忽略并拒绝客户端伪造；只使用服务端主体 | 请求／审计 actor 对比 |

## 6. REQ-RBR-007：状态机、灰度、并发与暂停恢复

### 6.1 E0／E1 契约与集成

| 用例 | 级别 | 步骤 | 预期结果 | 证据 |
|---|---|---|---|---|
| RBR-007-S01 合法状态覆盖 | E0 | 对状态表每条合法边执行固定夹具 | 状态、revision、副作用与表一致 | 转移矩阵结果 |
| RBR-007-S02 非法状态覆盖 | E0＋E1 | PENDING→CANARY、APPROVED→ACTIVE、CANARY→ROLLOUT 等 | 409，无 Assignment／Batch 副作用 | 响应、DB 无新增 |
| RBR-007-W01 Workflow 分离 | E0＋E1 | 从 DRAFT 走到 READY_TO_RELEASE | Workflow 不冒充部署；PackageRelease 只在合格 Artifact／Evaluation 后创建 | 两对象时间线 |
| RBR-007-C01 重复部署（AC-14） | E0＋E1＋E2 | 同键同体发送两次 start／rollout | 返回前次／当前 operation，节点不重复部署 | Operation、节点激活次数 |
| RBR-007-C02 幂等键冲突 | E1 | 同键不同请求体 | 409，无第二次写 | requestHash、审计 |
| RBR-007-C03 revision 并发 | E1 | 两个 rollout 使用同 expectedRevision | 仅一个成功，另一个 409 | DB 条件更新、最终 revision |
| RBR-007-C04 pause／rollout 竞态 | E1＋E2 | 并发 pause 和 rollout | 线性结果明确；pause 成功后无新批；在途范围可追 | Operation 顺序、Batch 列表 |
| RBR-007-C05 resume／rollback 竞态 | E1 | 并发恢复旧 Release 和创建 rollback | 旧 Release 不复活，rollback 血缘清晰 | 两 Release、revision、审计 |
| RBR-007-E01 事件重放／乱序 | E0＋E1 | 重放旧 Observed、乱序 ready／drift | 投影幂等，旧事件不覆盖新事实；无法排序则阻断 | 事件 ID、投影 revision |
| RBR-007-T01 空目标／超范围 | E1 | selector 为空或含 approvedScope 外目标 | 422 `EMPTY_RELEASE_SCOPE`／APPROVED_SCOPE_EXCEEDED | candidateAssignmentIds、candidateSnapshotDigest、targetAssignmentIds、PDP |
| RBR-007-G01 样本不足 | E0＋E1＋E2 | sampleCount 小于 minSampleSize 或观察窗未结束 | `insufficient_evidence`，不 rollout | OnlineWindow、Batch BLOCKED |
| RBR-007-P01 暂停接单边界 | E1＋E2 | RUNNING 存在时 pause，再创建新 TaskRun | 新批／新任务拒绝；RUNNING 不终止 | Release、Assignment、TaskRun |
| RBR-007-P02 恢复重验 | E0＋E1＋E2 | pause 后分别使审批、评估、签名、drift、Gate 失效再 resume | 任一失效均保持 PAUSED；全部解决才恢复 | blockingReasons、每次响应 |

### 6.2 多节点 E2

| 用例 | 环境与步骤 | 预期结果 | 必须证据 |
|---|---|---|---|
| RBR-007-R01 正常分批 | 至少两个真实 DSH 节点；首批 ready、在线 passed 后扩量 | 每批冻结目标、Observed digest 一致；未满足前不扩量 | 节点／Assignment／Batch／在线窗口全链 |
| RBR-007-R02 部分失败（AC-15） | 首批至少一节点激活失败，另一节点成功 | 成功／失败范围清晰；Release PAUSED；下一批未创建 | 两节点日志、Target 状态、Release blockingReasons |
| RBR-007-R03 digest drift | 一节点上报错误 digest／artifactId | Assignment drift，Target 不 ready，批次阻断 | Observed、drift、TaskRun 拒绝 |
| RBR-007-R04 能力／依赖未就绪 | 节点有心跳但缺能力、依赖或容量 | 不 ready、不接单、不扩量 | 心跳、能力证据、接单拒绝 |
| RBR-007-R05 激活失败旧版（AC-13） | 已运行旧版时下发不兼容新 Artifact | 旧版继续运行；新目标不 ready；结构化错误 | 前后进程／rpc 证据、错误、旧任务探针 |
| RBR-007-R06 暂停恢复实机 | 灰度中暂停，尝试新任务，再恢复 | 不杀 RUNNING；新任务拒绝；恢复不跳过门禁 | 任务时间线、Release／Assignment／节点日志 |
| RBR-007-R07 断线重连 | 节点断线、心跳过期、重连并回执 | 过期后不 ready；重连按最新 Desired 收敛，不重复部署 | 心跳时间、事件 ID、激活次数 |

多节点用例若只运行一个真实节点，则结果标记“环境不满足／NOT RUN”，不得写成部分通过。

## 7. REQ-RBR-008：回滚与外部补偿

| 用例 | 级别 | 步骤 | 预期结果 | 证据 |
|---|---|---|---|---|
| RBR-008-N01 独立 rollback Release | E0＋E1 | 从 source 选择历史 target 发起 rollback | 新 releaseId，记录 rollbackOfReleaseId／targetReleaseId；source 内容不被改写 | 三对象血缘和审计 |
| RBR-008-X01 目标不兼容 | E0＋E1＋E2 | 历史 Artifact 与当前 Runtime／能力不兼容 | 回滚审批／下发被拒绝，不伪报恢复 | 兼容结果、Assignment 不变 |
| RBR-008-X02 评估不可复用 | E0＋E1 | dataset／gate／runtime 绑定不等 | 要求新评估，不沿用历史 passed | bindingDigest、拒绝原因 |
| RBR-008-A01 回滚审批 | E1 | 普通回滚绕过审批；紧急回滚超范围／超时 | 普通回滚拒绝；紧急路径严格按 Human／SEC 策略并事后审计 | ApprovalRound、scope、时限 |
| RBR-008-C01 重复回滚 | E0＋E1＋E2 | 同键同体重复 rollback | 返回原 rollback Release／operation，不重复切换 | Operation、节点激活次数 |
| RBR-008-T01 旧 RUNNING（AC-16） | E1＋E2 | 旧 RUNNING 存在时完成回滚 | TaskRun 固定旧 Release／Artifact／Runtime，运行不被重派 | TaskRun 前后快照、模型／节点事件 |
| RBR-008-T02 旧 PENDING | E1＋E2 | 回滚后派发旧 PENDING | 因 Assignment／Release 不匹配失败关闭，不隐式改派 | 结构化错误、TaskRun 状态 |
| RBR-008-T03 新任务 | E1＋E2 | rollback Assignment ready 后创建新任务 | 固定 rollback Release／Artifact，digest 一致 | TaskRun、Assignment、节点证据 |
| RBR-008-R01 部分回滚失败 | E2 | 多节点回滚，一节点失败 | source 不自动 ACTIVE；各目标真实状态保留；可继续受控修复 | 两 Release、Target、节点日志 |
| RBR-008-R02 回滚中断线 | E2 | 回滚中节点断线再重连 | 不伪报 ready；按最新 Desired 幂等收敛 | Operation、Observed 时间线 |
| RBR-008-B01 配置回滚不补偿 | E0＋E1 | 原 TaskRun 有外部业务写入记录，再回滚 | 原 businessTransaction 不变，无自动重放；UI 明示未补偿 | 业务记录、补偿为空、UI |
| RBR-008-B02 独立补偿 | E1（隔离业务夹具） | 创建补偿、审批、同幂等键重试、返回 receipt | 独立状态和业务幂等；重试不二次写入；有 businessReceipt 才完成 | 原交易、补偿审批、幂等日志、receipt |
| RBR-008-B03 补偿失败 | E1（隔离业务夹具） | 补偿超时／拒绝／部分失败 | 配置 rollback 状态不回写；补偿 FAILED／待人工，不能显示成功 | 两状态、错误和审计 |

真实 MES／ERP／QMS 补偿属于相应业务 Owner 的 E2／E3 验收；隔离夹具通过不得替代。

## 8. Migration、浏览器与实机通用验收

### 8.1 Migration

| 用例 | 级别 | 步骤 | 预期 | 证据 |
|---|---|---|---|---|
| MIG-01 空库升级 | E1 | 在隔离 PostgreSQL 从空库执行全部 Migration | 顺序可重复、约束和索引正确 | 版本表、Schema dump、日志 |
| MIG-02 旧库升级 | E1 | 使用脱敏固定旧数据快照执行扩展／回填 | 旧对象保留；无法完整计算的标 LEGACY_LIMITED | 前后行数、抽样血缘、回填报告 |
| MIG-03 旧代码兼容 | E1 | 新 Schema 上运行旧只读 API／旧节点契约 | 不崩溃、不误读新状态；受限新对象不发布 | 兼容测试和版本信息 |
| MIG-04 不可变约束 | E1 | 直接 SQL 改 RolePackage／Artifact／审批历史 | trigger／CHECK 拒绝 | SQL 错误和审计 |
| MIG-05 回退 | E1 | 升级后切回兼容代码并执行回退预案 | 不 DROP 新数据，审计保留；旧代码不能误解新对象 | 回退步骤、数据校验 |
| MIG-06 故障中断 | E1 | 回填／切换中断后重试 | 幂等，无重复对象和半审批状态 | 中断点、重试日志、约束 |
| MIG-07 收缩门禁 | 设计审查＋E1 | 在观察窗前尝试 DROP 旧路径 | 未被本任务／切片允许；收缩需独立 ADR | 评审记录、Migration 内容 |

### 8.2 浏览器

| 用例 | 级别 | 覆盖 | 预期 |
|---|---|---|---|
| UI-01 正常全链 | E1；实机链 E2 | 编辑、冻结、构建、评估、审批、灰度、回滚 | 每步显示权威对象、完整 digest 可复制、操作状态可追 |
| UI-02 无权限 | E1 | 各角色和跨租户直接访问路由／按钮 | 不泄露私有内容；API 仍 403；无权限不是空列表 |
| UI-03 加载／依赖失败 | E1 | API 500、超时、Manifest／评估／Observed 部分失败 | 独立错误和重试，不把旧数据当最新成功 |
| UI-04 异步和重复点击 | E1 | Build／Approval／Rollout 处理中连续点击 | 按钮状态明确，同 operation，不重复创建 |
| UI-05 revision 冲突 | E1 | 两会话编辑和同 revision 操作 | 409 详情和刷新／比较路径，不自动覆盖 |
| UI-06 审批失效 | E1 | Artifact／scope／policy／过期变化 | staleReasons、轮次、payloadHash 可见，无绕过按钮 |
| UI-07 Desired／Observed | E1＋E2 | pending、ready、drift、failed、offline | 五种事实分开；实际 digest、回执和 lastError 可见 |
| UI-08 样本不足／批失败 | E1＋E2 | insufficient_evidence、部分目标失败 | 阻断原因和范围清晰，不显示通过 |
| UI-09 回滚提示 | E1＋E2 | 旧 RUNNING／PENDING／新任务和外部写入 | 版本边界准确，明确未自动补偿 |
| UI-10 可访问性 | E1 | 键盘、焦点、缩放、状态非仅颜色 | 危险确认和错误可感知、可操作 |

### 8.3 基线页面与子功能逐屏验收映射

以下逐屏用例锚定 [ui-preview.md UI-01～08](./ui-preview.md)，按当前 `localhost:7100` 已有导航/组件运行；属于后续 E1 浏览器/API 验收，当前全部 **NOT RUN**。此映射不把预览图当作实现。

| 页面 | 必须逐项操作和核对 | 权威事实/接口 | 拒绝与异常验收 |
|---|---|---|---|
| UI-01 RoleDefinition | 搜索/过滤、详情打开、分组编辑、保存与并发 revision 冲突 | `/api/v1/roles`、revision/If-Match、AST closure receipt | 403 不泄露对象；409 展示服务端与编辑差异；latest/失效引用不可保存 |
| UI-02 岗位包工作台 | 五阶段切换；改上游对象清空下游选择；精确版本资产闭包选择并冻结 | RoleDefinition→RolePackage→BuildArtifact→Release→Assignment lineage | 无 AST allow/依赖不闭合不冻结；旧包 digest 不变；列表刷新失败不变成空列表 |
| UI-03 BuildArtifact / Evaluation | 选择包、创建构建、查看 attempt 与逐文件清单、对最终 Artifact 运行评估 | BuildArtifact、ArtifactManifest、EvaluationRun/evaluationBindingDigest | 同名路径/bytes 改动/回读失败拒绝；dataset/gate/runtime/baseline 变化显示 staleReasons |
| UI-04 PackageRelease | 创建发布、列表/详情切换、状态路径、暂停/恢复与审批中心跳转 | PackageRelease + 固定 contentDigest + operation revision | PENDING 不重复展示审批写操作；409 状态冲突刷新；stale evaluation/scope 禁止扩量 |
| UI-05 Approval Center | 待审批/已决筛选；检查 payloadHash/scope/Evaluation/SEC IDs；分别批准/驳回 | RBR ApprovalRound ↔ SEC Request/Decision/ActionExecution | actor 来自服务端；nonce 不显示；重复消费同 receipt；拒绝、过期、撤权及 stale 分开呈现 |
| UI-06 Unified Deployment | 添加 ReleaseTarget、浏览批次、刷新每目标回执、暂停/推进门禁 | ReleaseBatch/Target、Fleet Assignment Desired/Observed/ready | null 策略或样本不足禁用推进；并发扩量只有一请求成功；部分失败不丢成功 receipt 且阻断下一批 |
| UI-07 Rollback detail | 选择 source/target、看兼容/范围预览、创建新 rollback Release、重复键重放 | rollback PackageRelease lineage、SEC scope、Assignment generation | 兼容失败/范围越权阻断；重复请求不再副作用；未收敛不标完成；外部补偿独立呈现 |
| UI-08 Assignment / TaskRun | 查看 Desired/Observed、ready 条件、接单意图/实况、taskRun 固定版本 | Assignment/Target、可信 node receipt、TaskRun pinned references | drift/过期回执禁止新任务；RUNNING 固定原 Artifact；旧 PENDING fail-closed；重试建新 TaskRun |

浏览器证据包括当次脚本结果、控制台异常、网络响应、截图／录屏和对象 ID；截图不能替代后端断言。

## 9. AC-06～16 追踪矩阵

| v3.1 AC | 对应用例 | 最低通过级别 | 当前状态 |
|---|---|---|---|
| AC-06 RoleDefinition 保存后编辑，RolePackage 不变 | RBR-001-I01、RBR-002-I02 | E1 | NOT RUN |
| AC-07 latest／依赖不闭合拒绝生产构建 | RBR-002-X01／X02／X03／A02／X04 | E1 | NOT RUN |
| AC-08 相同输入重复构建可比较 | RBR-003-N01／N02 | E1 | NOT RUN |
| AC-09 产物不含明文秘密 | RBR-003-S01 | E1 | NOT RUN |
| AC-10 Artifact 改后旧评估失效 | RBR-005-X01～X04 | E1 | NOT RUN |
| AC-11 范围改后旧审批失效 | RBR-006-X03 | E1 | NOT RUN |
| AC-12 审批后 digest 篡改，节点拒绝 | RBR-004-S01、RBR-006-S01 | E2 | NOT RUN |
| AC-13 新产物激活失败，旧版继续运行 | RBR-007-R05 | E2 | NOT RUN |
| AC-14 重复部署命令幂等 | RBR-007-C01／C02 | E1＋E2 | NOT RUN |
| AC-15 部分实例灰度失败，阻断下一批 | RBR-007-R02／R03／R04 | 多节点 E2 | NOT RUN |
| AC-16 回滚时旧 RUNNING 不变，新任务回滚版 | RBR-008-T01～T03 | E2 | NOT RUN |

## 10. REQ 追踪与最终证据包

| 需求 | 设计覆盖 | 必须最低证据 | 不能缺失的异常路径 |
|---|---|---|---|
| REQ-RBR-001 | S0 | E1 | revision、越权、冻结后编辑 |
| REQ-RBR-002 | S0 | E1 | latest、缺失、deprecated、越权、不闭合、不兼容 |
| REQ-RBR-003 | S1 | E1 | 非确定差异、Tool binding、秘密、存储失败 |
| REQ-RBR-004 | S1／S3 | E2 | 文件篡改、缺签名、未知 key、不可变 |
| REQ-RBR-005 | S2 | E1 | Artifact／dataset／gate／runtime／baseline 失效 |
| REQ-RBR-006 | S2 | E1；节点篡改 E2 | 职责分离、过期、scope／policy、拒绝、签名 |
| REQ-RBR-007 | S3／S4 | 多节点 E2 | 非法流转、并发、部分失败、样本不足、暂停恢复 |
| REQ-RBR-008 | S5 | 多节点 E2 | 不兼容、审批、旧 RUNNING／PENDING、新任务、补偿边界 |

每个最终证据包至少包含：

- runId、日期、环境、代码提交、Migration 版本、依赖版本和证据级别；
- RoleDefinition／Package／Build／Artifact／Evaluation／Approval／Release／Batch／Assignment／TaskRun ID；
- 完整 digest、payloadHash、签名 keyId、PDP／authzDecisionId；
- API 请求／响应、DB 约束结果、Outbox／Audit、节点日志和浏览器结果；
- 失败注入方式、成功／失败范围、恢复步骤和回滚结果；
- NOT RUN、未覆盖项和 QA／Manager／Human 各自结论。

## 11. E3 与长期运行保留项

以下不在当前设计任务和一般 E1／E2 中自动关闭：

- 企业 CA 的真实信任链、撤销和密钥轮换；
- 企业微信／企业身份的真实审批和撤权同步；
- 生产节点灰度、生产故障、网络分区和真实业务峰值；
- 长期 soak、Artifact／事件保留、对象存储生命周期和审计可检索性；
- 真实 MES／ERP／QMS 补偿与对账。

环境或授权未满足时统一记录 `NOT RUN／未验收`，不得写“风险可接受”代替 Human 决策。

## 12. 验收回滚计划

1. 任一 P0 失败：停止新构建、审批、批次和接单，保留失败对象及证据。
2. 灰度失败：pause 当前 Release，冻结后续批次，记录成功／失败目标；需要恢复时走独立 rollback Release。
3. Migration 失败：停止切换，保持旧读路径，按 additive 回退预案恢复代码；不删除审计和新数据。
4. 签名／权限失败：禁止新下发和审批，按 SEC 轮换／撤权流程处理，不用开发模式绕过。
5. 回滚失败：source 不自动复活，保持各 Assignment 真实 Observed，由 Manager／Runtime Owner 选择下一受控 Release。
6. 外部补偿失败：与配置回滚分开升级给业务 Owner，保留 businessTransactionId、幂等键和回执，绝不自动重放原写入。

## 13. 设计返工新增反例对照（后续仍 NOT RUN）

| DESIGN-E0 场景 | Requirement ID / 关联需求 | 静态断言 | 后续真实验收映射 | 状态 |
|---|---|---|---|---|
| RBR-10 SEC ApprovalRound／nonce 并发 | REQ-RBR-006、REQ-SEC-004/008 | abort 不消费；两个并发消费恰一赢家；唯一 ActionExecution 与业务副作用；Round 映射 SEC 消费 | RBR-006-A01/A02/C01、SEC nonce 原子消费 E1 | 仅参考模型；E1 NOT RUN |
| RBR-11 灰度并发与部分恢复 | REQ-RBR-007、REQ-FLT-003/004、REQ-EVA-005 | revision CAS 只建一批；部分失败保留成功目标并 PAUSE；null 阈值拒绝；修复后 fresh Gate 再扩量 | RBR-007-R01/R02/G01/P02，多节点 E2 | 仅参考模型；E1/E2 NOT RUN |
| RBR-12 重复回滚和 Assignment drift | REQ-RBR-008、REQ-FLT-003/005、REQ-RUN-002/004 | 同键相同 Release、active pair conflict、漂移阻止完成和 source supersede，目标 digest 收敛才允许新 TaskRun | RBR-008-C01/T01/T02/T03/R01，多节点 E2 | 仅参考模型；E1/E2 NOT RUN |
| RBR-13 RoleDefinition 并发冻结 | REQ-RBR-001/002、REQ-AST-002/003/004 | E0 race reference; E1 DB If-Match + AST closure authorization + frozen RolePackage immutability | E1 NOT RUN |

当前阈值字段仍为 null，任何夹具使用的 minSampleSize=1、observationWindowSeconds=0 或 maxFailureCount=0 都标为 fixtureOnly，不进入 schema 示例的生产策略，不构成人类业务决策。

## 14. Task Order 关联需求补充验收（均后续 NOT RUN）

| Requirement ID | 设计合同 | 后续验收用例 | 证据级别 | 当前执行状态 |
|---|---|---|---|---|
| REQ-AST-002 | RolePackage 冻结时重新取得权威闭包与授权 receipt | RBR-002-N01、A02、I02；并发冻结 RBR-13 | E0 reference；E1 AST/DB | E1 NOT RUN |
| REQ-AST-003 | 生产引用固定 versionId；latest/deprecated/缺失拒绝 | RBR-002-X01/X03、RBR-13 unauthorized closure | E0 reference；E1 AST/DB | E1 NOT RUN |
| REQ-AST-004 | Tool 来源、Schema、risk 与 secretRef 固定；秘密扫描失败关闭 | RBR-003-S01、X01 | E0 secret fixtures；E1 scanner/API | E1 NOT RUN |
| REQ-SEC-002 | Subject/Resource/Action/Environment/Context 实际 PDP；跨租户默认拒绝 | RBR-SEC-002-A01：tenant/role/scope 四类对象权限分别拒绝 | E1 | NOT RUN |
| REQ-SEC-003 | 人员与 Node Principal 分离；Node 只能写自身 Observed | RBR-SEC-003-A01：伪造 nodeId/tenantId、跨实例 receipt | E1＋Fleet E2 | NOT RUN |
| REQ-SEC-004 | Approval payload、scope、expiry、撤权与 nonce 单次消费 | RBR-10、RBR-SEC-004-A01：自审、abort、nonce race、重放 | E0 reference；E1 SEC transaction | E1 NOT RUN |
| REQ-SEC-006 | secretRef only，扫描及调用点解析 | RBR-SEC-006-S01：输入/产物秘密导致 FAILED 且日志不回显 | E0 fixture；E1 scanner/object storage | E1 NOT RUN |
| REQ-SEC-007 | 固定供应链版本、Manifest/signature 验证、未知 key 拒绝 | RBR-01、RBR-09；RBR-SEC-007-S01：tamper/unknown/revoked key | E0 reference；E2 node verify | E2 NOT RUN |
| REQ-SEC-008 | 审批、发布和节点链可审计；只追加并关联 request/trace/tenant | RBR-08、RBR-10、RBR-12；RBR-SEC-008-A01：DB update denied/export reauth | E0 reference；E1 DB/audit | E1 NOT RUN |
| REQ-FLT-003 | Assignment 是实例×岗位调度权威，范围和配额独立 | RBR-04、RBR-11、RBR-12；RBR-FLT-003-R01 | E0 reference；E2 多 Assignment | E2 NOT RUN |
| REQ-FLT-004 | Desired/Observed digest、能力、依赖、容量和心跳共同决定 ready | RBR-04、RBR-11；RBR-FLT-004-R01 | E0 reference；E2 Fleet/Node | E2 NOT RUN |
| REQ-FLT-005 | 节点验签、原子激活、旧版本保留、重复命令幂等 | RBR-12；RBR-FLT-005-R01：激活失败仍保留旧 RUNNING | E0 reference；E2 nodes | E2 NOT RUN |
| REQ-FLT-006 | CapabilityDeclaration 控制兼容和 pause/cancel 能力 | RBR-04、RBR-12；RBR-FLT-006-C01 | E1 contract；E2 Agent | E2 NOT RUN |
| REQ-RUN-002 | TaskRun 创建固定 Assignment/Release/Artifact/Runtime | RBR-06、RBR-07、RBR-12；RBR-RUN-002-T01 | E1 DB/API；E2 TaskRun | E2 NOT RUN |
| REQ-RUN-003 | 调度校验 tenant/scope/Assignment/capability/resources，不静默降级 | RBR-04、RBR-12；RBR-RUN-003-T01 | E1 scheduler; E2 runtime | E2 NOT RUN |
| REQ-RUN-004 | TaskRun 命令异步、revision/commandId 可对账 | RBR-06、RBR-10/11；RBR-RUN-004-C01 | E0 reference；E1 API race | E1 NOT RUN |
| REQ-RUN-005 | retry 创建新 TaskRun，不覆盖旧运行事实 | RBR-07、RBR-12；RBR-RUN-005-T01 | E1 DB/API；E2 runtime | E2 NOT RUN |
| REQ-EVA-002 | EvalDataset/EvalCase 固定版本、输入和风险字段 | RBR-02、RBR-09；RBR-EVA-002-D01 | E0 reference；E1 evaluator | E1 NOT RUN |
| REQ-EVA-003 | Gate 固定安全硬门禁、样本和业务阈值来源 | RBR-11；RBR-EVA-003-G01 Human 决策卡 | E0 reference；E1 gate | E1 NOT RUN |
| REQ-EVA-004 | EvaluationRun 绑定最终 Artifact 和评估版本 | RBR-02、RBR-09；RBR-EVA-004-X01 | E0 reference；E1 evaluator | E1 NOT RUN |
| REQ-EVA-005 | 在线评估分桶；样本不足显示 insufficient_evidence | RBR-11；RBR-EVA-005-G01 窗口和样本不足 | E0 reference；E2 online gate | E2 NOT RUN |

