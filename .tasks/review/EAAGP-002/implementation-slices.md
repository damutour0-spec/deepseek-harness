# EAAGP-002 Full-stack 实施切片

- 状态：`proposed`，供 Manager 排期和 Developer 可实施性评审
- 唯一建议主责：Full-stack Developer B（S0～S5 全部端到端负责）
- 集成负责人：Manager Agent
- 独立验收：QA／Reviewer，待分配
- 设计依据：[架构设计包](./architecture-design-package.md)、[发布状态机](./release-state-machine.md)、[验收计划](./acceptance-plan.md)

## 1. 切片原则

1. 本文件是后续实施计划，不授权当前任务修改生产代码、Migration 或节点。
2. S0～S5 按依赖串行，不把 UI、API、DB 分给不同人形成“半功能并行”。每片由同一主责完成 UI、API、Service、数据库／Migration、权限、安全、联调、自动化测试、文档和 Demo。
3. 跨域权威能力由 AST、SEC、EVA、Fleet／Runtime 主责提供；Developer B 不在 RBR 内另造一套规则。
4. 每片都保持旧读路径或可回退适配，不在切片中途做破坏性 DROP。
5. 每片完成后先 Developer 自测，再 QA、Manager、Human 分层验收；前片未通过不进入后片。
6. 真实多节点、真实模型和生产证据只在对应环境执行，不用 mock 升级证据级别。

## 2. 总依赖与里程碑

| 切片 | 端到端业务结果 | 前置契约 | 主要需求 | 最高计划证据 |
|---|---|---|---|---|
| S0 | 岗位定义可编辑、冲突可拒绝、冻结包完整且不可变 | AST 闭包、SEC PDP | 001、002 | E1 |
| S1 | 构建可重放、Artifact 全内容可校验、秘密失败关闭 | AST 兼容、对象存储、Runtime digest | 003、004 | E1；节点契约 E2 准备 |
| S2 | 合格评估才能审批，审批失效和签名链完整 | EVA、SEC 审批与密钥 | 005、006 | E1 |
| S3 | Workflow／Release 状态机和单 Assignment 从审批到 ready 收敛 | Fleet／Runtime 单节点能力 | 007 基础、AC-13／14 | E1＋单节点 E2 |
| S4 | 多节点分批、在线门禁、暂停恢复和失败阻断 | EVA 在线、Fleet 多节点 | 007、AC-15 | 多节点 E2 |
| S5 | 新 rollback Release、TaskRun 边界和实机回滚 | S3／S4、Runtime 旧版恢复、业务补偿接口 | 008、AC-16 | 多节点 E2；E3 另行 |

## 3. S0：RoleDefinition／RolePackage 闭环

### 目标与范围

从一个 RoleDefinition revision 开始，完成编辑、并发冲突、权威依赖解析、知识／策略／Runtime 固定、完整 packageDigest 和只读冻结包页面。

### 完整技术层

- **DB／Migration**：RoleDefinition definitionJson／revision；RolePackage 完整 payload、closureSnapshotId、dependencyDigest、knowledgeSnapshots、packageDigest、不可变 trigger。C-06 AST schema 扩展/权威映射未接受前，不开始依赖闭包字段的 Migration 或回填。
- **Service／API**：POST／GET／PUT roles、POST packages；If-Match、Idempotency-Key、409／422；服务端闭包冻结和 digest。
- **权限／安全**：SEC 租户和对象级 PDP；AST 资产使用 ACL；跨租户默认拒绝；审计 authzDecisionId。
- **UI**：完整 RoleDefinition 编辑器、冲突对比、闭包预览、deprecated／缺失／不兼容错误、冻结包只读和完整 digest。
- **测试**：E0 canonical digest／revision／闭包校验；E1 PostgreSQL 不可变、API 并发和浏览器编辑冻结。
- **文档**：API、Schema、事件、权限、Migration 和用户操作说明同步更新。

### 依赖

C-06 是 RolePackage freeze、DB schema 与浏览器闭包预览的硬前置：AST 当前只返回七个已有字段，缺失字段的权威来源和 canonical 映射须先由 AST/Manager 接受；未接受时 Demo 应演示明确阻断，不生成 RolePackage。

EAAGP-001 提供 `resolveRoleClosure`、dependencyDigest 和知识 snapshotId；EAAGP-003 提供 PDP。依赖未就绪时只允许契约测试，不交付“客户端闭包”的临时生产路径。

### Demo

1. 编辑岗位并保存；两个会话使用同一 revision 保存，后写者得到 409。
2. 冻结包含精确 Tool／Schema／知识快照的岗位包，展示完整闭包和 packageDigest。
3. 再编辑 RoleDefinition，旧 RolePackage digest 和内容不变。
4. 分别演示 latest、缺依赖、deprecated、越权和不兼容被 422／403 拒绝。

### 完成门禁

REQ-RBR-001／002 的 E0／E1 用例通过；数据库直接 UPDATE 冻结内容被拒绝；浏览器无权限和加载失败路径通过。

### 实施回滚

关闭新编辑／冻结写入口，保留旧只读 API；代码回退到兼容读取，新表和审计保留。不得删除新 RolePackage；已冻结新包若旧代码无法识别则禁止其进入后续构建。

## 4. S1：确定性构建、完整 Artifact 与技术评估基础

### 目标与范围

从 S0 RolePackage 一键创建 BuildJob，经兼容检查、秘密扫描、规范化构建、对象存储和完整 Manifest，得到节点可重算的 contentDigest；支持重复构建比较。

### 完整技术层

- **DB／Migration**：BuildJob、ArtifactManifest 元数据、StoredArtifactObject、BuildComparison、构建日志引用和状态约束。
- **Service／API**：BuildJob 创建／查询／重试、兼容矩阵、秘密扫描、对象上传回读、Manifest／contentDigest、比较记录。
- **权限／安全**：Builder 权限、最小对象存储凭证、日志脱敏、全输入／产物扫描；secretRef only。
- **Runtime 契约**：统一下载 Manifest／文件和 digest 算法；篡改、缺文件、未知路径、部分下载失败关闭。
- **UI**：构建状态／attempt、脱敏日志、兼容依据、扫描结果、文件列表、完整 digest、重复构建差异。
- **测试**：E0 确定性、JSONB 顺序、路径规范化、秘密夹具、签名／篡改；E1 对象存储故障、Migration、API；真实节点校验留 S3。
- **文档**：Artifact format、canonicalization、存储生命周期、错误码和运维清理策略。

### 依赖

C-06 是 RolePackage freeze、DB schema 与浏览器闭包预览的硬前置：AST 当前只返回七个已有字段，缺失字段的权威来源和 canonical 映射须先由 AST/Manager 接受；未接受时 Demo 应演示明确阻断，不生成 RolePackage。

AST 兼容结果；对象存储抽象；Runtime 主责确认完整 Manifest 契约。保留旧 `/build-artifacts` 适配，但旧窄 digest 对象标记 LEGACY_LIMITED，不进入新生产发布。

### Demo

1. 相同 RolePackage／Compiler／Runtime 构建两次，展示 Manifest／逐文件 digest 一致。
2. 改变一个产物字节，contentDigest 改变；缺 Tool runtime binding 和不兼容 Runtime 被拒绝。
3. 注入固定测试秘密夹具，BuildJob FAILED，日志不回显秘密。
4. 模拟对象上传后回读 digest 不符，不创建可发布 Artifact。

### 完成门禁

REQ-RBR-003／004 的 E0／E1 用例通过；对象存储和 DB 不存在“半成功可发布 Artifact”；构建差异有分类记录。

### 实施回滚

停止新 BuildJob 入口，旧 Artifact 保持只读；回退构建消费者但不得把 LEGACY_LIMITED 当成新完整 Artifact。未引用新对象按保留策略清理，已引用对象不得删除。

## 5. S2：评估绑定、审批轮次与签名

### 目标与范围

从 S1 Artifact 创建版本化 EvaluationRun，再从合格 Workflow 创建固定绑定的 PackageRelease；完成 ApprovalRound、职责分离、payloadHash、签名和全量失效。

### 完整技术层

- **DB／Migration**：EvaluationRun 完整绑定、ReleaseWorkflow、PackageRelease 新签名内容、ApprovalRound／Decision／Signature、失效和过期约束。
- **Service／API**：评估创建／查询、Release 创建、审批轮次／决策、签名、旧 approve 适配、payloadHash 和失效计算。
- **权限／安全**：SEC 服务端 principal、职责分离、双人策略、拒绝原因、过期／撤权、key rotation；审计不可变。
- **EVA 接口**：版本化 Dataset／Gate、runtime／baseline、evaluationBindingDigest、技术／质量／安全结论分型。
- **UI**：评估绑定和 staleReasons、审批 payload／范围／风险／轮次／过期、决策和签名 keyId；失效后无继续按钮。
- **测试**：E0 payload canonical、签名篡改／未知 key、失效矩阵；E1 API 并发、审批过期、职责分离、Migration 和浏览器。
- **文档**：Approval payload v2、签名轮换、旧 API 弃用、权限矩阵和审计查询。

### 依赖

C-06 是 RolePackage freeze、DB schema 与浏览器闭包预览的硬前置：AST 当前只返回七个已有字段，缺失字段的权威来源和 canonical 映射须先由 AST/Manager 接受；未接受时 Demo 应演示明确阻断，不生成 RolePackage。

EVA 和 SEC 契约必须先评审。技术检查可保留为独立类型，但不得被 UI 或 API 缩写为业务质量通过。紧急回滚审批不在本片自行决定。

### Demo

1. 未评估或评估不适用时审批返回 409。
2. 合格评估后创建审批轮次，提交者自批被职责分离拒绝，合格审批人批准后得到签名。
3. 分别修改 Artifact、dataset、gate、runtime、approvedScope、policy 和过期时间，旧评估／审批按矩阵失效。
4. 篡改 digest、payloadHash 或使用未知 key，验证端拒绝。

### 完成门禁

REQ-RBR-005／006 E0／E1 通过；审批 Decision、Signature、Release APPROVED 原子；客户端 approverId 不再被信任。

### 实施回滚

停止新审批和签名入口，已 APPROVED 新 Release 不可进入部署；保留旧只读链和审计。代码回退不得恢复客户端 approverId，也不得删除新审批历史。

## 6. S3：双状态机与单 Assignment 端到端收敛

### 目标与范围

将 S2 APPROVED Release 通过 ReleaseWorkflow／PackageRelease 分离的状态机下发到一个 Assignment，完整展示命令受理、Desired、Observed、ready 和 TaskRun 固定版本；实现操作幂等和基础暂停。

### 完整技术层

- **DB／Migration**：Release 状态／revision、ReleaseOperation、单批 Batch／Target、Outbox 投影、Observed 证据引用。
- **Service／API**：start-canary、online-evaluate、activate、pause／resume、operation 查询；If-Match、条件 UPDATE、事件幂等。
- **Fleet 接口**：Assignment 原子 Desired 更新、服务端 ready、接单门禁和心跳新鲜度；RBR 不修改 Observed。
- **Runtime 接口**：验签、完整 digest、激活、结构化错误；单 active Artifact；激活失败恢复旧版由 Runtime 主责验证。
- **UI**：状态时间线、五种事实、Assignment／实例 digest、回执、错误和 operation 状态。
- **测试**：E0 全状态转移表；E1 非法流转、重复命令、并发、旧事件乱序、浏览器异步状态；单真实 DSH E2 收敛和 TaskRun。
- **文档**：状态机、事件、Assignment 契约、运维 repair 和回退手册。

### 依赖

C-06 是 RolePackage freeze、DB schema 与浏览器闭包预览的硬前置：AST 当前只返回七个已有字段，缺失字段的权威来源和 canonical 映射须先由 AST/Manager 接受；未接受时 Demo 应演示明确阻断，不生成 RolePackage。

S0～S2 全部通过；Fleet／Runtime 提供单节点真实环境和旧版恢复能力。不得用模拟心跳申请 E2。

### Demo

1. APPROVED 后启动单目标批次，页面依次显示 Operation ACCEPTED、Desired 已写、Observed 回执、Assignment ready。
2. 重复同一部署命令返回原 operation，不重复激活。
3. 非法 APPROVED→ACTIVE 被拒绝；digest 不符时 Assignment drift，TaskRun 不创建。
4. 新 Artifact 激活失败时旧版继续运行并显示结构化错误；若该 Runtime 能力未通过，则 S3 不退出。
5. 创建真实 TaskRun，验证固定 Release／Artifact／Runtime。

### 完成门禁

REQ-RBR-007 基础状态机和 AC-13／14 单节点证据通过；不存在仅改 Release 状态就显示已部署的路径。

### 实施回滚

操作者 pause 新 Release，停止新批次和新任务；保留真实 Observed。代码回退使用旧只读投影，不直接 SQL 改状态；必要时通过后续受控 rollback Release 切换，但完整回滚功能在 S5 前不得宣称可用。

## 7. S4：多节点批次、在线门禁、暂停恢复

### 目标与范围

把 S3 单目标扩展为两个以上真实 DSH 节点的冻结批次，按工厂／岗位／标签／比例选择目标，接入门禁、样本不足、失败阻断和安全恢复。

### 完整技术层

- **DB／Migration**：candidateAssignmentIds/candidateSnapshotDigest/targetAssignmentIds、从 1 起连续编号的 batchNo、cumulativeTargetBps、online Gate version/digest、在线窗口、样本／门禁结果、blockingReasons 和可由 ReleaseTarget 推导的部分失败范围。
- **Service／API**：目标解析、rollout 下一批、在线窗口查询、暂停／恢复全量重验、失败和 drift 投影。
- **EVA／Fleet／Runtime**：真实在线分桶、minSampleSize、观察窗、能力／依赖／容量、节点失败和乱序回执。
- **权限／安全**：Release Operator 范围权限，危险操作二次确认，scope 超限和越权目标拒绝。
- **UI**：批次目标、比例、成功／失败／pending、样本不足、观察窗、Desired／Observed、最后错误和恢复阻断原因。
- **测试**：E0 状态／门禁组合；E1 并发和 API；E2 两个以上真实 DSH 的部分失败、暂停恢复和扩量；浏览器 E1／E2。
- **文档**：灰度策略、告警、批次 repair、应急暂停和证据保留。

### 依赖

C-06 是 RolePackage freeze、DB schema 与浏览器闭包预览的硬前置：AST 当前只返回七个已有字段，缺失字段的权威来源和 canonical 映射须先由 AST/Manager 接受；未接受时 Demo 应演示明确阻断，不生成 RolePackage。

Human 决定灰度阈值、样本量、观察窗和失败容忍；EVA 提供 insufficient_evidence；Fleet 提供多节点环境。默认任一失败和样本不足均阻断。

### Demo

1. 首批两个真实节点 ready 且在线样本足够后，才允许下一批。
2. 让一个节点激活失败或 digest drift，展示成功／失败范围并自动暂停，下一批未创建。
3. 构造样本不足，decision=insufficient_evidence，不允许 rollout。
4. 暂停时旧 RUNNING 继续、新 TaskRun 被拒绝；审批失效后 resume 被拒绝，恢复有效后按状态机继续。

### 完成门禁

REQ-RBR-007 和 AC-15 的多节点 E2 证据通过；单节点结果不可替代。长期 soak／生产灰度仍属 E3，另行验收。

### 实施回滚

立即 pause Release，停止后续批次和新任务，保留成功／失败目标真实状态；需要恢复旧版本时走 S5 rollback Release。代码回退不删除批次证据，不把 BLOCKED 改为 SUCCEEDED。

## 8. S5：独立回滚与外部业务补偿边界

### 目标与范围

从当前 Release 创建指向历史 Artifact 的新 rollback Release，经兼容／评估／审批和 Assignment 收敛，证明旧 RUNNING 不变、旧 PENDING 失败关闭、新任务走回滚版；外部补偿保持独立。

### 完整技术层

- **DB／Migration**：rollbackOfReleaseId、targetReleaseId、operationKind、替代关系、BusinessCompensation 关联和审计。
- **Service／API**：rollback 创建、目标兼容检查、评估复用检查、独立审批、回滚批次、source SUPERSEDED。
- **Fleet／Runtime**：Assignment 原子切换、旧 PENDING 失败关闭、激活失败旧版恢复、回滚中部分失败和重复命令。
- **权限／安全**：普通／紧急回滚策略、二次确认、职责分离、补偿独立审批和幂等。
- **UI**：source／target／rollback 血缘、审批、目标收敛、TaskRun 边界和“未撤销外部写入”提示。
- **测试**：E0 回滚状态和绑定；E1 旧 PENDING／新任务／并发；E2 多节点真实回滚、旧 RUNNING、部分失败；补偿只用隔离业务夹具，真实外部补偿另验。
- **文档**：回滚运行手册、紧急策略、TaskRun 边界、补偿契约和已知限制。

### 依赖

C-06 是 RolePackage freeze、DB schema 与浏览器闭包预览的硬前置：AST 当前只返回七个已有字段，缺失字段的权威来源和 canonical 映射须先由 AST/Manager 接受；未接受时 Demo 应演示明确阻断，不生成 RolePackage。

S3／S4 和 Human 回滚决策完成；Runtime 旧版恢复有真实证据；业务 Owner 定义补偿接口。没有 businessReceipt 不得显示补偿完成。

### Demo

1. 当前 Release 有旧 RUNNING 和旧 PENDING 时发起 rollback，展示新 rollback Release 和独立审批。
2. 回滚收敛后旧 RUNNING 仍固定原 Artifact，旧 PENDING 派发失败关闭，新 TaskRun 固定 rollback Artifact。
3. 重复 rollback 不创建第二个有效执行；部分目标失败时 source 不自动复活。
4. 外部已写入仍保留，仅创建补偿申请；隔离补偿夹具返回 businessReceipt 后才显示补偿完成。

### 完成门禁

REQ-RBR-008 和 AC-16 的 E1／E2 通过；配置回滚与业务补偿结论分开。E3 生产回滚未执行时明确保留。

### 实施回滚

暂停 rollback 和 source 的新扩散，保持各 Assignment 最后真实 Observed；由 Manager／Runtime Owner 选择另一个受控 Release 修复。代码回退不得把 source 原地改 ACTIVE，不得自动重放外部业务。

## 9. 共享文件串行顺序和真实落点

本表规定后续实施的依赖顺序，不构成当前编码授权。每个共享文件在任何时候只有一个 Developer 主责；跨领域契约须先被相应 owner/Manager/Human 接受，Task Order 单独批准后才可编码。

| 阶段 | 文件／范围 | 唯一主责与前置 | 必须完成的结果 | 回滚边界 |
|---|---|---|---|---|
| 0. 契约冻结 | AST、SEC、EVA、FLT/RUN 的 accepted API/schema/action/event | 各领域 Owner + Manager；本设计草案本身不够 | 固定 resolveRoleClosure、SEC ApprovalRequest/consume receipt、EvaluationBinding、Fleet Assignment generation/ready、TaskRun dispatch 检查字段 | 未 accepted 不进入跨域代码 |
| 1. DB expand | 每领域独立 additive SQL；建议新增 governance/db/migration-v32-rbr-release.sql，先建 RoleDefinition/Package/Manifest/Evaluation/Release/Batch/Target/Operation/outbox 外键、约束和索引 | Full-stack Developer B 主责 RBR Migration；SEC/AST/Fleet owner 独立交付其表；只加不删 | 空库/旧库 expand 兼容，回填状态明确，legacy digest 标记 LEGACY_LIMITED；不可变和幂等唯一约束 | 暂停新写，保留新表/审计，旧读路径继续 |
| 2. SEC 审批权威 | `governance/src/sec-approvals.ts` + `governance/src/sec-approval-kinds.ts`（勘误：原写 `governance/src/approvals.ts`，见 §11.1） | SEC Developer 唯一主责；Principal/PDP、Decision、request、nonce、ActionExecution 和 receipt 契约先就绪 | 唯一 nonce 消费、角色分离、same request replay 返回同 receipt、跨服务 outbox | 停止新消费，不删 Decision/Execution/Audit |
| 3. AST 精确闭包 | governance/src/asset-production.ts | AST Developer 主责；SEC authz 和 AST owner closure receipt 契约就绪 | resolveRoleClosure 精确版本/传递依赖/授权 receipt，给 RolePackage freeze/build 两次复核 | 关闭 freeze/build 写入口，历史版本只读 |
| 4. Fleet Desired/Observed | governance/src/fleet-v1.ts 与 governance/src/fleet-auth.ts | Fleet Developer 主责；Fleet Assignment generation、Observed 和 readiness owner 契约就绪 | Assignment Desired/Observed 权威、ready 派生、receipt sequence 去重、acceptNewTasks 和 TaskRun 调度检查 | 停止新 Desired，保留最后真实 Observed；不伪造 ready |
| 5. RBR service / API 注册 | 新增隔离 governance/src/role-release.ts（若代码结构评审确认）；只在 governance/src/v1.ts 注册 RBR routes；governance/src/index.ts 如需装配最后追加 | Developer B 唯一主责；阶段 1–4 contract/API 完成 | RoleDefinition、RolePackage、Workflow、Artifact、Evaluation 引用、Release 状态机、idempotency/outbox/SEC/Fleet receipt 完整服务；v1.ts 仅路由和 schema 注册 | 禁止新建 Workflow/Release/batch；保留查询和审计兼容 |
| 6. Console | `RoleReleasePages.tsx` 的 RoleDefinition/Build/Release、`TaskPackageStudio.tsx` 五阶段、`GovernanceChainPages.tsx` Approval/Assignment、`DeploymentsPage.tsx` 批次/Target；`types/platform.ts`、`api.ts`；最后按现有路由接入 `App.tsx` | Developer B 主责页面；共享类型只串行改动；逐页对应 [ui-preview.md UI-01～08](./ui-preview.md) | 保留 localhost:7100 现有导航/布局/读写链；RoleDefinition 搜索/详情/revision；工作台精确资产闭包选择；Build manifest+EvaluationRun；Release 状态/SEC 关联；单一 Approval Center 决策；Deployment Desired/Observed/ready/批次；Assignment/TaskRun 详情；回滚放在 Release lineage，不造第二个发布事实 | 隐藏危险写操作，旧只读页/兼容 API 保留；新增接口未接时 disabled 并显示依赖；局部 revert 对应 UI 子功能而不丢既有列表/详情读路径 |
| 7. Migration runner registration | governance/db/migrations.mjs | Manager 指定唯一合并人；全部独立 SQL 通过 migration review 后最后登记 | 顺序显式、重复运行安全、旧版启动可识别 | 回退代码不 DROP 新表；入口可停用但保留证据 |
| 8. 集成入口 | root scripts / route registration / shared test entry | Manager 串行合并 | 按 Developer/QA/Manager 门禁执行 | 只在集成负责人批准回退时处理 |

这样消除旧排序里 v1.ts 先于 approvals/AST/Fleet 权威模块造成的未定义依赖。业务 SQL 文件先 expand；共享 Migration registry 最后注册。任何同一文件不能由多领域同时编辑。RoleReleasePages 和 API type 属于共享 Console 时，Developer B 也要先与资产中心 owner 排出顺序，不能拿静态预览直接覆盖既有 UI。

### 9.1 从首个 Demo 到完整 Demo 的逐片退出

- S0 Demo：Role Studio 编辑并发冲突→AST 固定精确闭包→RolePackage digest 复算→冻结后再次编辑不改旧包；演示 403/latest/缺依赖拒绝。
- S1 Demo：同输入二次构建摘要一致；逐文件 bytes 与 Manifest digest 可复算；秘密命中/路径别名/存储回读差异均不可发布。
- S2 Demo：最终 Artifact 与 EvaluationBinding 精确一致；改变 dataset/gate/runtime/scope 后旧 Evaluation/Approval stale；SEC 请求/Decision/ActionExecution ID 连续，nonce 并发只消费一次。
- S3 Demo：单 Assignment Desired→Observed→Fleet ready 全时间线，approval/签名/评估有效才能部署；重复命令返回相同 operation。
- S4 Demo：两节点批次正常扩量、并发 advance、样本不足、部分失败暂停、失败目标修复后新观察窗；没有 Human threshold 不得 start。
- S5 Demo：新 rollback Release 血缘、目标兼容、同键重试、活动 pair 冲突、Assignment 暂不收敛、RUNNING/PENDING/新 TaskRun 边界和独立业务补偿状态。
- Full Demo 必须从一份 RoleDefinition 开始串到回滚完成；包含被拒绝的一条异常路径，并带 runId、对象 ID、digest、SEC/Fleet receipt、Audit、Migration 版本和可复现证据。不能拼接不同任务/环境的截图当成一次全链。

## 10. 每片通用交付清单与回退门禁

每个切片必须提交：

- 负责目录、接口影响、需求映射和实际修改文件；
- Migration 升级／兼容／回退证据；
- E0／E1／E2 实际命令、结果和证据路径，未执行项 `NOT RUN`；
- 浏览器正常、无权限、加载失败、异步中和冲突路径；
- Demo 录屏或逐步结果（按环境允许），不能用截图替代 API／DB 证据；
- 未覆盖项、风险、回滚步骤和 QA／Manager／Human 分层结论。

通用回退门禁：先停止新写和新发布，保留审计与不可变对象，切回兼容读路径，再评估代码回退；任何数据收缩都需独立批准。后续集成分支按仓库规定执行 `npm test`，本设计任务不执行。

## 11. 勘误注与 rebase 记录（22c4d795 → daed91a）

- 设计基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`（2026-11-06）。
- Dev 评审基线：`daed91a`；`git rev-list --count 22c4d795..daed91a` = **86**。
- 本记录复核时工作区 HEAD：`97b9cf0`（`daed91a` 之后 +10 提交，含 `ed86f21` PEP/PDP 与幂等六段键基座）。
- 口径：**已有** = 基线之后已在库／已注册路由；**复用** = 已有实现，本切片只补契约／适配；**增量** = 本切片真正新增的代码、表列或路由。
- 总原则：§9 共享文件表仍是串行依据；凡本文件前文与本节不一致处，以本节为准。完成报告分「本轮新增」与「复用已验证」两栏。

### 11.1 P0-3 勘误：SEC 审批权威文件

- **原文（已废止）**：§9 阶段 2（本文件第 259 行）写「SEC 审批权威 | `governance/src/approvals.ts`」。
- **勘误**：SEC 审批权威是 **`governance/src/sec-approvals.ts`**（服务函数、7 条路由、`/expiry/sweep`）与 **`governance/src/sec-approval-kinds.ts`**（7 类 kind、payload 校验、`approvalPayloadHash`）；`sec-approvals.ts:20-21` 明确 `approvals`／`approval_decisions`／`approval_nonce` 的写 SQL 只允许出现在这两个文件，并由 `test/sec-approvals-boundary.test.mjs` 机读校验。
- **`approvals.ts` 的性质**：仅 50 行，是 M3-1 移动审批遗留（`approval` 表、`BIGSERIAL`、`POST/GET /approvals`、`POST /approvals/:id/decide`），由 `index.ts:134` 的 `registerApprovals` 注册，与 SEC 审批无关。
- **实施规则**：S2 及后续涉及 SEC 审批的改动只进 `sec-approvals.ts`／`sec-approval-kinds.ts`；`approvals.ts` 保持不动，若要下线另开「legacy 移动审批 → 410／只读」独立卡（本设计不授权修改）。禁止在 `approvals.ts` 上实现 Round／Execution／receipt，避免第二套审批事实源。
- **依据**：`index.ts:154` 的 `registerSecApprovals`；`migration-v32-sec-approvals.sql`（`approval_nonce` 与 `approvals`／`approval_decisions` expand）；`sec-approval-kinds.ts` 的 `APPROVAL_KINDS`。
- **验证（2026-11-17）**：静态核对文件与 `index.ts` 注册顺序；本卡未改代码、未跑 SEC 审批测试（NOT RUN，见完成报告的未覆盖清单）。

### 11.2 逐切片「已有／增量」

| 切片 | 已有（`22c4d795` 之后落地，2026-11-17 复核） | 本切片真正增量 | 处置 |
|---|---|---|---|
| S0 RoleDefinition／RolePackage | `role_definition`（`tenant_id`／`status`）、`role_package`（`assets`／`policies`／`evaluation`／`content_digest`）、`role_package_assets`；`v1.ts` 的 `POST/GET /api/v1/roles`、`POST /api/v1/roles/:id/packages`、`GET /api/v1/role-packages` | `definitionJson`／`revision`／If-Match、`frozenPayload`＋`packageDigest`＋`frozen`、闭包快照与 digest、不可变校验；`role_package.tenant_id` 回填来源固定为 `role_definition.tenant_id` | 复用现有聚合与精确版本校验，扩列＋冻结语义 |
| S1 确定性构建／Artifact | `build_artifact`、`compiler.ts` 的 `compileDshPackage`／`digestContent`／`loadDshToolBindings`、`skill_bundle`、`release_manifest`；`v1.ts` 的 `POST/GET /api/v1/build-artifacts`；`asset-production.ts:616-642` 的 ReleaseManifest 路由 | BuildJob／attempt／比较记录、完整 Manifest 与对象回读、秘密扫描、对象存储故障关闭 | 复用编译与内容寻址，增量补构建作业与比较 |
| S2 评估绑定／审批轮次／签名 | `evaluation_runs` 与 `evaluation_binding_digest`（`migration-v32-rbr-evaluation-binding.sql`）、`release-signing.ts`、`package_release.approve/reject`（`v1.ts:296-338`）；SEC 审批 `sec-approvals.ts` 7 路由＋3 表＋7 kind | ApprovalRound／ActionExecution／businessReceipt、签名 v2（绑定 round／approval／evaluation／selector／scope／risk／policy／payloadHash） | **SEC 侧只改 `sec-approvals.ts`／`sec-approval-kinds.ts`**（§11.1）；RBR 侧只做绑定与签名 |
| S3 双状态机／单 Assignment | `package_release`（`revision`／`paused_from_status`／`previous_successful_release_id`）、`release_workflows`（`current_step`／`revision`）、`release_targets`、`runtime_assignments`（`accept_new_tasks`／`revision`／`observed_*`）；`v1.ts` 的 8 条 `RELEASE_TRANSITIONS` | `role-release.ts` 唯一状态机归属、Release／Workflow 状态映射表、单 Assignment Desired/Observed／generation、ready 派生 | 先把 `v1.ts` 的 8 条边纳入迁移矩阵，再迁移状态机；`v1.ts` 只保留路由转发 |
| S4 多节点批次／在线门禁 | `release_targets`（`batch_no`／`desired_action`／`observed_status`／`last_error`）；`market_session*`／`market_lease`／`market_ready_evidence`（T4-DELIV） | `cumulativeTargetBps`／`onlineGate*`／`sample*`、批次 API 与并发 advance、Human 阈值 | 扩列＋服务编排；Human 阈值未定前不得 start |
| S5 回滚与业务补偿 | `package_release.previous_successful_release_id`、`SUPERSEDED` 边、`release_manifest`；`evaluation_runs.release_id`／`release_content_digest`（`migration-v31-skill-manifest.sql`） | `rollbackOfReleaseId`、rollback lineage、补偿申请／receipt／状态机、同键重试与活动 pair 冲突 | 新建补偿表；回滚不改写 source 历史 |

### 11.3 完成判据调整

1. 每片完成报告必须写明「本轮新增」与「复用已验证」；已有表／路由不得重建或重注册。
2. S2 的路由与 SQL 归属检查：`approvals`／`approval_decisions`／`approval_nonce` 的写 SQL 只能出现在 `sec-approvals.ts`／`sec-approval-kinds.ts`；`approvals.ts` 零改动。
3. E2 环境依赖（多节点、旧版恢复、真实 DSH）不阻塞代码合并；代码门禁与切片退出门禁分开记录（P1-11）。

## 12. REBASE-001-003 注记（2026-12-04，HEAD 1824527）

> 只追加。不改写上文，也不改写 2026-11-17 的 FROZEN 原文。该冻结记录已经把 Dev 4 P0 排除在冻结范围外；此排除在 HEAD `1824527d3c2dd8077c0dbaef2a2ea0df9790d598` 仍然有效。本节不是实施授权。
> 权威全文：`.tasks/in-progress/REBASE-001-003/rebase-evidence.md`。

### 12.1 依赖位置

003 先定审批对象、PEP 与幂等。001 提供 `POST /api/v1/asset-versions/batch-consume-check`。002 只调用这两侧，不自建审批事实源，也不在闭包解析里做许可。

### 12.2 本包处置

- **U-07**：SEC 审批权威是 `sec-approvals.ts` 与 `sec-approval-kinds.ts`（`index.ts:182` `registerSecApprovals`）。`approvals.ts`（`index.ts:146`）是移动审批遗留。§9 阶段 2 指向 `approvals.ts` 的句子被本节取代。遗留文件的下线另开卡，本设计不授权修改它。
- **U-08**：`resolveRoleClosure` 在 HEAD 已是可调用函数，HTTP 路径即 batch-consume-check。上文「代码中 0 次」被本节取代。002 组包与构建复核调用该 API，不信任客户端闭包。解析器里的本地授权残余不能当成 SEC Decision；`ast.version.consume` 与 `rbr.package.create` 仍各自由 PEP 判定。
- **A-2**：003 `$defs.approvalRequest` 与 `$defs.actionExecution` 是唯一定义。002 的 `secApprovalRequest` / `actionExecution` 必填名目前与 003 相同，这仍是两份 JSON。002 保持为投影，不再增加字段。实施读取 003。本单不删除冻结 JSON。字段名单相同不等于单份事实源。

### 12.3 兼容性、验收证据、状态

兼容性与验收证据的全表在证据文件 §5、§6。本包要点：移动审批 API 保持；SEC 路径保持；RolePackage 必须绑定服务端闭包快照；不扩大 Grant。负向测试要求无 consume 权限时组包失败且失败来自 PEP，非审批人 decide 返回 403。

U-07、U-08、A-2 为 **REBASED**。没有 IMPLEMENTED、VERIFIED 或 ACCEPTED。U-08 的 PDP 拆分仍是实施缺口。REBASED 不等于已实施。
