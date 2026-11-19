# EAAGP-002 岗位与发布中心：基线内增量界面设计

![沿用现有平台导航与页面骨架的八个子功能设计预览](./ui-preview.png)

> 本稿是从 `http://localhost:7100/` 实际页面和控制台组件出发的增量设计，不是现有产品截图，也不代表新交互已经实现。图中少数既有指标计数（RoleDefinition、RolePackage、BuildArtifact、PackageRelease、ReleaseTarget、RuntimeInstance）取自只读检查时的单次真实 API 快照；这些值会变化，不能作为验收阈值。示例记录、digest、状态、批次和门禁值是 DESIGN-E0 合成夹具。页面壳层、导航层级、列表/详情分栏和卡片风格沿用当前控制台；新字段和新操作只有在相应 API、权限和审计落地后才能启用。

## 1. 真实基线与优化原则

2026-11-06 只读查看本地运行中的 `http://localhost:7100/`，进入“任务、岗位与发布”逐页查看了 RoleDefinition、岗位包工作台、BuildArtifact、PackageRelease、发布审批和统一部署中心；未触发创建、审批、下发或状态迁移。

| 现有页面 / 组件 | 已有真实功能 | 当前主要缺口 | 本稿增量方向 |
|---|---|---|---|
| RoleDefinition / `RoleReleasePages.tsx` | `GET/POST /api/v1/roles`，创建岗位、真实列表 | 列仅 ID/名称；没有详情、编辑 revision、闭包预览 | 在同一列表增加搜索、详情抽屉和分组式编辑器；编辑/精确引用 API 未接入时明确显示未启用 |
| 岗位包工作台 / `TaskPackageStudio.tsx` | 同时读取 roles、packages、builds、releases、instances、assignments；五阶段导航、血缘栏、真实创建包/构建/发布/Assignment；技术评估入口 | assets 当前是 JSON 文本；未呈现逐资产 AST 判定、最终 Artifact EvaluationRun、SEC 审批轮次与灰度批次 | 保留五阶段流程与右侧 lineage rail；把原始 JSON 改成精确版本选择器与依赖闭包表；增加绑定评估/SEC/批次细节 |
| BuildArtifact / `RoleReleasePages.tsx` | `GET/POST /api/v1/build-artifacts`；按包选择构建；可见 build 列表、digest、Runtime、创建发布入口 | 缺 build attempt/分阶段日志、逐文件 manifest、技术评估绑定/失效原因 | 在现有列表—详情版式里扩充构建步骤、manifest 和 EvaluationRun 面板 |
| PackageRelease / `RoleReleasePages.tsx` | 真实 Release 列表与详情；创建发布；状态动作及签名/digest 展示 | 当前详情没有审批 payload/SEC 关联、目标/批次、样本门禁；审批动作出现在发布页与审批页两处 | 发布页作为状态权威详情；审批决定只在 Approval Center 执行，发布页保留状态和跳转 |
| 发布审批 / `GovernanceChainPages.tsx` | `PENDING_APPROVAL` 列表；真实 approve/reject API；已决列表展示签名和审批人 | 列表字段少；看不到 Request/Round/Decision/ActionExecution 关联、评估、批准范围和失效原因 | 保持待办表和已决表；选中一行后右侧显示不可变 payload、SEC 映射和可审计决定 |
| 统一部署中心 / `DeploymentsPage.tsx` | 可部署发布列表；添加 ReleaseTarget；显示实例、batchNo、desiredAction、observedStatus、lastError；跳转实例 Desired/Observed | 目标表没有完整 Desired/Observed digest/Assignment.ready；没有批次门禁/并发扩量/样本窗/暂停恢复/回滚链 | 保留“上方添加目标 + 左列表 + 右详情”；增加批次面板与逐目标收敛状态；回滚作为 Release 的血缘子页 |

查看当时页面显示过 `28 RoleDefinition / 29 RolePackage / 27 BuildArtifact / 28 PackageRelease`，审批 `0 PENDING / 24 DECIDED`，部署页显示 `24` 个可部署发布、`23` 个目标、`21` 个实例。它们仅是读取时的单次动态快照，不是验收阈值、环境保证或多节点/生产证据。

### 1.1 保留的产品骨架

- 保留现有全局左导航、“任务、岗位与发布”二级导航、平台顶栏、PageHeading、Metrics、列表/详情分栏、StatusTag 和右侧事实栏；本轮不另造一套独立工作台视觉语言。
- 保留“岗位包工作台”作为端到端入口；RoleDefinition、BuildArtifact、PackageRelease、Approval Center、Unified Deployment 仍是可直接进入的对象页面，支持从血缘中的对象 ID 跳转。
- 列表选中是只读浏览；创建、编辑、审批、下发、暂停、恢复和回滚都清楚显示当前对象、目标对象、digest、权限结果和写入回执。
- 页面始终区分 `命令已受理`、`Desired 已写入`、`Observed 已回报`、`Assignment.ready` 和 `TaskRun 已成功`。客户端不构造权威 actor、Decision、ready、nonce 或依赖闭包。

## 2. 页面与子功能规格

### UI-01 RoleDefinition 列表、详情和编辑

| 区域 / 子功能 | 目标交互与字段 | 状态 / 守卫 | 当前基线映射 |
|---|---|---|---|
| 列表工具栏 | 沿用当前创建栏；增加 ID/名称搜索、owner/status 过滤、刷新时间和“创建岗位”；列为名称、ID、revision、负责人、状态、最新更新时间、RolePackage 数 | API 加载显示 skeleton；筛选 0 条显示“清除筛选”；403 不渲染跨租户数量 | 当前仅 ID/名称，列表 `GET /api/v1/roles`；筛选字段待 API 提供 |
| 详情抽屉 | 从表行进入；页头固定 roleId/revision/definitionDigest/status/owner；下方 Overview、输入输出、工作流、模型与 Runtime、策略、上下文/知识、配额、评测验收分组 | 详情读取失败保持列表；revision 与读取版本不一致显示 stale 提示，不允许基于旧值提交 | 当前没有详情 API/抽屉，需新增读契约 |
| 结构化编辑 | 每组字段原位编辑；引用选择器显示精确 AssetVersion ID、版本、digest、发布状态和 AST receipt；默认不选择 `latest`；依赖闭包预览显示 required/optional、传递依赖、冲突/撤销原因 | 更新带 `If-Match: revision`；409 显示服务端/本地字段差异和“重新载入”，不静默覆盖；AST deny 或当前 AST Schema 缺少 closureSnapshotId/ACL/Knowledge/compatibility 权威字段时阻止冻结；显示 `C06_CONTRACT_INCOMPLETE`、缺字段清单和 decision/trace ID | 当前 `POST /api/v1/roles` 只创建；PUT/If-Match/closure preview 均为提案 |
| 创建与保存 | 创建表单最小必填 id/name；进阶字段放到详情编辑器；保存成功刷新列表并定位新角色 | 403/409/422 提供稳定错误码、字段路径和 requestId；离开前有未保存提示 | 现有创建调用可沿用；更新操作需新接口与权限 |

### UI-02 岗位包工作台（现有五阶段骨架）

| 阶段 | 目标子功能 | 主区字段与操作 | 完成/阻塞判据 |
|---|---|---|---|
| 01 选择岗位 | 搜索并选择真实 RoleDefinition；跳转“管理岗位” | 名称、ID、owner、revision、状态、已有包数；选择后重置下游对象选择 | 只能选择可读且未删除岗位；无岗位显示前往创建 |
| 02 冻结岗位包 | 保留当前“选择版本或冻结新包”；用资产树/表替代原始闭包 JSON | `RoleDefinition.revision`；版本标签；资产类型；每行 `assetVersionId`、`versionDigest`、状态、来源、AST 判定；包裹住 policies/evaluation/runtime requirements；显示 closureSnapshotId/dependencyDigest/packageDigest/contentDigest | 精确 ID 固定；缺失/未发布/越权/不兼容任一项显示行级原因并禁用冻结；冻结成功只追加新 RolePackage，不修改旧包 |
| 03 中心构建 | 沿用选择现有 BuildArtifact / 创建真实构建；可跳转独立构建页 | RolePackage ID/digest、Runtime type/version、compiler version、兼容性；提交后显示 workflow/attempt、阶段进度、日志引用和产物 ID | 创建返回不等于构建成功；构建失败保留 attempt/errorCode；失败或 digest 不完整时不可进入审批 |
| 04 评估与发布 | 明确先对最终 Artifact 建立 EvaluationRun，再创建待审批 Release | artifactId/contentDigest、datasetDigest、gateDigest、runtimeVersion、baselineDigest、evaluationBindingDigest；显示 staleReasons；创建 Release 后显示审批状态和 SEC Request/Round 链接 | EvaluationRun 必须引用最终 Artifact；任何绑定字段变化使评估 stale；未通过/未知不展示“申请审批”可操作按钮 |
| 05 Assignment | 继续沿用真实实例选择、Desired 发布和接单开关 | Assignment ID、Desired Release/Artifact/digest、Observed Artifact/digest/sequence/time、Fleet.ready、`acceptNewTasks` 与 `observedAcceptNewTasks`、drift/lastError；提供“打开统一部署中心” | 保存只写 Desired；显示“等节点回报”；Observed digest 对齐仍不能单独视为 ready；ready 全满足之前不显示接单成功 |
| lineage rail | 保留当前右栏并从纯 ID 列表扩展为逐段可点事实链 | RoleDefinition→RolePackage→BuildArtifact→EvaluationRun→ApprovalRound/SEC→PackageRelease→ReleaseTarget→Assignment；每段有状态、ID、digest 前缀和更新时间 | 断链/不存在时显示 missing link 与来源接口；不从上一对象推造下一对象 |

阶段点击行为保持当前语义：点击 stage 仅切换当前面板；点 lineage 对象跳到相应对象详情；切换上游 Role/Package 时清空所有下游选中值并重读列表；刷新显示最后成功读取时间，错误对象单独显示，不把其他接口的空结果覆盖为“无数据”。

### UI-03 BuildArtifact 与最终产物评估

| 区域 | 详细设计 | 按钮/接口关联 | 拒绝/失败呈现 |
|---|---|---|---|
| 构建表单 | 延续顶部 `COMPILE / 从岗位包构建` 卡；改为 RolePackage 搜索选择 + digest 摘要 + Runtime/compiler 兼容性预检；点击中心构建后固定 requestId/idempotencyKey | 当前 `POST /api/v1/build-artifacts` 保留兼容；工作流/attempt 路由属于新增契约 | package 不可读/不兼容时禁用；重复提交返回同一 attempt；pending 显示 spinner + 当前阶段 |
| 构建列表 | 沿用左侧构建记录按钮；显示 ID、RolePackage、Runtime、状态、创建时间、digest 前缀 | 当前 `GET /api/v1/build-artifacts` | 旧记录不完整时标“legacy evidence incomplete”，不能伪显示 PASS |
| 构建详情 | 保留右侧 detail；扩展成 Overview、产物文件、日志、评估四个区段 | BuildArtifact ID / packageId / runtime / compiler / manifestDigest / contentDigest | 内容读取失败、摘要不一致、文件秘密扫描失败分别给 errorCode；禁止直接拿部分 Artifact 建 Release |
| 文件清单 | 表格列 path、size、mediaType、objectDigest、source；按 canonical path 排序；支持复制单行/整体 digest | `ArtifactManifest.files[]` + canonical rules | duplicate path、path traversal、对象回读不符、非法编码分别阻断；不只展示绿色总 digest |
| 最终 Artifact 评估 | 从详情启动；列表显示 dataset/gate/runtime/baseline 与 binding digest；评估运行完成后按 gate 展示 decision、sampleCount、failureCount | `POST /api/v1/evaluation-runs`（基线工作台已有技术评估入口）；补 EvaluationRun read/detail 路由 | staleReasons 带来源对象与版本；FAILED/INCONCLUSIVE/STALE 均不可审批；业务质量结论不得由技术回归代替 |

### UI-04 PackageRelease 发布详情和状态动作

保留当前“顶部创建发布 + 左侧 Release 列表 + 右侧详情/动作面板”。右侧详情按 `摘要 / 评估 / 审批 / 灰度目标 / 事件` 分区，始终显示 PackageRelease ID、Artifact ID、同一 contentDigest、审批状态、签名 keyRef、最新事件和 revision。

| Release 状态 | 当前可见操作 | 目标 UI 行为 | Guard 提示 |
|---|---|---|---|
| PENDING_APPROVAL | 当前页面和审批页均有审批动作 | 只显示“等待审批”及“在审批中心查看”；审批通过/驳回入口只保留在 Approval Center，避免双重提交 | 展示 SEC Request/Round、payloadHash、approvedScope 与 expiry；禁止客户端 actorId |
| APPROVED | 进入灰度 | 跳统一部署中心的批次配置；先看被批准 scope 和目标兼容结果 | 超范围目标行标出 scope 外并禁用；在线评估策略未决时不能创建首批 |
| CANARY / ONLINE_EVALUATING / ROLLOUT | 在线评估、扩量、暂停、全量激活 | 动作区展示当前批次、required/min sample、已观测数、失败率、剩余观察窗、上次 gate run；暂停为显式主动作 | 策略数值为 null 时显示 `POLICY_INCOMPLETE`；观察窗未结束且 sampleCount < minSampleSize 时由样本/窗口字段派生 `WAITING_FOR_SAMPLE`，Batch.status 保持 EVALUATING；观察窗结束仍不足时显示 `BLOCKED / INSUFFICIENT_EVIDENCE`；不能自动补默认值 |
| PAUSED | 恢复 | 展开 blockers、暂停原因、旧状态、暂停时间；恢复前显示重算结果 | evaluation/approval/scope/signature/Fleet 任一 stale 或拒绝都保持暂停；恢复请求并发用 If-Match/revision |
| REJECTED / EXPIRED / STALE / FAILED | 当前 UI 只对部分状态展示终态文字 | 展示稳定原因码、SEC 决定/执行引用、所需修复；“重新申请”创建新 Round/Release，不覆盖旧事实 | 禁止复用旧 nonce 或旧 APPROVED 事实 |
| ACTIVE / SUPERSEDED | 当前 UI 显示终态或标记取代 | 显示当前 Desired 与 Observed 收敛数；存在旧 Assignment 漂移时仍显示 rollout 不收敛 | 状态终态不代表所有节点都 ready；逐目标展示失败和最后回执 |

### UI-05 Approval Center（SEC 唯一审批事实）

| 子功能 | 设计字段与行为 |
|---|---|
| 待审批列表 | 延续当前待审批表；增加 RolePackage、Artifact/digest、EvaluationRun/bindingDigest、申请者、提交时间、scope summary、过期时间；可按待办/已到期/已失效筛选 |
| 审批详情 | 选中记录时右侧显示 immutable payload diff、payloadHash、approvedScope（tenant/site/role/targets/batch cap）、rolloutPolicyDigest、EvaluationRun 与 staleReasons；隐藏 nonce 原文 |
| 批准/驳回 | 保留当前 `approve/reject` 操作入口，但点击先显示签署摘要与职责分离；actor 从服务端 session 派生；调用 SEC ApprovalRequest/Decision 并关联 RBR ApprovalRound |
| 决定后回执 | 显示 secApprovalRequestId、secDecisionId、secActionExecutionId、签名 keyRef、Decision/ActionExecution 状态及业务结果核实状态；APPROVED ≠ 已发布/已部署/ready |
| nonce 消费 | 界面只显示 `nonceState: AVAILABLE/CONSUMED/EXPIRED` 和执行 receipt，不呈现 nonce 值；重复消费展示既有 ActionExecution，不能再次触发业务效果 |
| 已决列表 | 延续当前“已审批记录”表；扩充 status、审批人、scope、digest、签名、时间和关联 Release；REJECTED/EXPIRED/STALE 不折叠为普通已审批 |

### UI-06 Unified Deployment：目标、批次和收敛

| 区域 | 目标字段/行为 |
|---|---|
| 添加目标 | 保留当前发布/实例/batchNo 表单；将实例选项改为带 nodeId、runtime compatibility、当前 Assignment、health、drift 的选择器；显示选中 Release 的 `approvedScope` 和 Artifact digest；只有权限和兼容性守卫通过才启用提交 |
| 批次导航 | Release 详情上方展示 Batch 01…N、状态、`planned / accepted / desired / observed / ready / failed` 计数；批次和比例只读自服务器 ReleaseTarget/rollout policy |
| 目标表 | 每行显示 targetId、instance/node、batch、Desired action/artifact/digest、Observed artifact/digest/sequence/age、Assignment.ready、接单目标/实际、attempt、lastError、更新时间 |
| Desired 与执行分离 | `下发已接受` 只更新目标意图；节点 `Observed` 来自可信回执；Fleet.ready 是服务端派生；所有三段各显示来源时间戳 |
| 在线门禁 | 门禁卡显示观察窗起止、已计/最小有效样本、失败率/阈值、gateDecision、evaluationBindingDigest；进度不足时显示还缺的样本/时长 |
| 并发扩量 | “推进下一批”显示本批 gate 版本、剩余 blockers 和 If-Match revision；后端原子比较当前 batch/release revision；多管理员同时点击只有一次有效，其余收到 409 并刷新 |
| 部分失败 | 状态条 `PARTIAL_FAILURE / PAUSED`；成功目标保留成功 receipt；失败目标可重试前显示 retryable 与 attempt/errorCode；未完成的批次阻断下一批，不抹掉已成功写入 |
| 样本不足 | `WAITING_FOR_SAMPLE` 是由 sampleCount/minSampleSize/window 派生的 UI 标签，不是 Batch.status；窗口仍开放时 Batch.status=EVALUATING，结束后仍不足则 Batch.status=BLOCKED、onlineDecision=INSUFFICIENT_EVIDENCE 并加入 Release blocker。不能把空样本作为 0% 失败率；Human 决策卡未定的门限保留“策略未批准”，操作禁用 |

### UI-07 Rollback：从 Release 血缘创建新回滚发布

Rollback 不作为已有功能呈现。目标交互放在 PackageRelease 详情“回滚”分区和 Unified Deployment 血缘侧栏，从源 Release 选定兼容的历史 target Release 后，显示影响预览并创建新的 `operationKind=ROLLBACK` PackageRelease。

| 界面区域 | 字段/状态 | 阻断逻辑 |
|---|---|---|
| 回滚候选 | sourceReleaseId/sourceArtifact/digest → targetReleaseId/targetArtifact/digest；目标 Runtime、RolePackage、签名/兼容检查 | target 缺失、撤销、无法验证或运行时不兼容时禁用创建；不得只使用节点 previousArtifact 指针 |
| 影响预览 | 实例数、当前 Desired/Observed、Assignment.ready、进行中 TaskRun 数、目标批次、approvedScope | 目标集合超出原审批范围时需要新的 SEC 申请；scope 不能在 UI 临时扩大 |
| 请求与幂等 | 同一 idempotencyKey/requestHash 返回同一 rollback Release；同 key 异载荷显示 409；活动 source/target/scope 重复显示已有 operation 链接 | 不触发第二个 Release 或第二次副作用；nonce 原子消费由 SEC PEP 处理 |
| 收敛进度 | 每个 Assignment 独立 Desired/Observed/artifact/digest/ready/sequence/error；source 状态保持 PAUSED，直到目标收敛规则满足 | 未收敛不可显示回滚完成；旧 RUNNING 固定原 Artifact；旧 PENDING 派发时 FAILED_CLOSED；新 TaskRun 只在新目标 Assignment ready 后创建 |
| 外部业务补偿 | `NOT_REQUESTED / REQUIRED / UNKNOWN / COMPLETED`、外部业务 receipt/ActionExecution 链接 | 配置回滚不代表 MES/ERP/QMS 副作用已撤销；未完成时在页头持续显示提示 |

### UI-08 Assignment / TaskRun 版本收敛详情

| 子功能 | 显示内容 | 交互与约束 |
|---|---|---|
| Assignment 过滤/列表 | Assignment ID、instance/node、RoleDefinition、Desired Release/Artifact/digest、Observed Artifact/digest/sequence、state/drift、heartbeat | 沿用运行中心现有 Assignment 列表与“实例 × 岗位”键；可从 UI-06 ReleaseTarget 跳入已选 Assignment |
| Desired/Observed 对照 | 每个字段并列展示来源 API、serverUpdatedAt、node sequence 和 lastError；接单目标与接单实际分开 | Desired 更新只表示控制面写入；不显示“已运行”或“ready”直到权威 node receipt 到达 |
| ready 派生 | Fleet.ready 状态、检查项（digest、Runtime compatibility、instance health、Assignment/drift、新任务策略）及阻断原因 | 客户端不可设置 ready；缺关键字段、心跳过期或身份校验失败均 fail-closed |
| TaskRun 血缘 | taskRunId、packageReleaseId、artifactId/contentDigest、RolePackage、创建时 Assignment revision、状态 | RUNNING 记录固定启动时版本；回滚不改写执行中的 TaskRun；旧 PENDING 派发时重新校验并可能 FAILED_CLOSED；重试创建新 TaskRun |
| 新任务接单 | `acceptNewTasks` / `observedAcceptNewTasks`、当前 ready target、计划接单阻断原因 | 只有 Release scope、Assignment 和 Observed 全一致才可接单；不收敛期间不对节点自动重试有副作用任务 |
| 支持诊断 | correlationId、最近控制命令/回执、receipt 链接、RBR ReleaseTarget ID | 复制诊断信息不包含 nonce、credential 或其他租户对象；重试仅在服务端给出 retryable=true 时显示 |

## 3. 全页面交互状态

| 状态 | 呈现 | 是否允许下一步 |
|---|---|---|
| Loading | 保留上次成功数据并标“正在刷新”；初次加载使用骨架；按 API 区块显示加载 | 写操作禁用直到所需权威对象完整 |
| Empty | 描述缺少哪种对象、可用的安全入口和所需权限；不自动创建示例记录 | 只显示有真实 API 的创建入口 |
| Forbidden / Not found | `403 ACTION_DENIED`、跨租户 `404 RESOURCE_NOT_FOUND`；复制 requestId/decisionId | 禁止重试绕过 PEP |
| Validation error | 字段旁展示 JSON Pointer/稳定 errorCode；精确 asset 行标记 AST 结果 | 有错误字段阻断冻结/构建/审批 |
| Revision conflict | 展示编辑前 revision、当前 revision 和字段并排差异；用户显式刷新/重放编辑 | 不自动覆盖；重新提交需基于新 If-Match |
| Stale | `staleReasons[]` 显示 source object、expected/observed digest、observedAt | 重新评估/申请新审批后再继续；旧签名不刷新成有效 |
| Partial failure | 成功目标与失败目标分表；receipt 不丢；错误给 retryable、attempt、correlationId | 未解决前阻断下一灰度批次/全量 |
| Unknown | 区分 ActionExecution 消费与外部业务结果；只显示查询/核实动作 | 禁止盲目重做外部副作用 |
| Policy pending | Human 决策卡项显示 `NOT APPROVED`、负责决策人、影响的动作 | 对应的扩量/恢复/阈值门禁保持禁用 |

## 4. 现有 API 与新增接口边界

现有 UI 已使用 `GET/POST /api/v1/roles`、`GET /api/v1/role-packages`、`POST /api/v1/roles/{id}/packages`、`GET/POST /api/v1/build-artifacts`、`GET/POST /api/v1/package-releases`、`POST /api/v1/package-releases/{id}/{approve|reject|canary|online-evaluate|pause|rollout|activate|resume|supersede}`、`POST /api/v1/evaluation-runs`、`GET /api/v1/runtime-instances`、`GET/POST /api/v1/runtime-assignments`、`GET/POST /api/v1/release-targets`。实现时先复用并补契约，不能为 UI 复制第二份 Release/Approval/Assignment 事实。

本轮属于设计；当前代码没有或未证明的能力都标为新增待实施：RoleDefinition revision/编辑/closure preview；EvaluationRun 详情与绑定失效；ReleaseWorkflow/attempt/manifest 查询；RBR ApprovalRound 对 SEC Request/Decision/ActionExecution 的关联查询；ReleaseBatch/target 的 CAS 推进与在线门禁；rollback Release 创建和血缘查询。其字段以 [数据结构](./data-structures.md)、[Schema](./data-contracts.schema.json)、[状态机](./release-state-machine.md) 和 [API 契约](./architecture-design-package.md) 为准。未接 API 的按钮显示 disabled + 具体依赖，不使用成功 toast 或 mock 值。

## 5. 视觉与可访问性细节

- 继续沿用现有 `#0d1110` 全局侧栏、白色 workspace rail、暖白内容底、白卡片、青绿色选中态和黑色主按钮；图中只画现有平台左导航的局部，不变更系统品牌与导航 IA。
- 页面标题始终使用现有 workspace/eyebrow/title/description 位置；统计卡显示权威数据源、更新时间和单位；长 digest 保留完整复制入口。
- 表格行可键盘聚焦；图标按钮有名称；失败/待处理同时使用文字和颜色；状态变化提供 live region 通知；不能仅以绿点区分“Approved/Observed/Ready”。
- 删除/回滚/审批/灰度扩量等高影响动作使用独立确认摘要；详情必须显示作用对象、digest、target count、策略和副作用边界；取消确认不写入状态。
- 视口变窄时先保留主对象和阻断原因，详情右栏转为折叠信息栏，批次表可横向滚动；响应式/键盘/屏幕阅读器实测仍是 E1 `NOT RUN`。

## 6. 截图与设计边界

- `ui-preview.png` 为沿用真实平台栅格和导航的 DESIGN-E0 增量稿，八屏分别覆盖岗位编辑、精确 RolePackage 冻结、构建与评估、Release 状态、SEC 审批、灰度目标、回滚收敛、Assignment 与 TaskRun 固定版本。
- 指标数字对应的实际快照与合成样本边界以本文件 §1 说明为准；不能从示例 gate/批次/回滚状态推断真实环境通过。
- 它是界面布局/字段映射预览，不是 localhost 截图、生产页面、自动化浏览器证据或新能力实现证明。
- 新状态/新接口都必须在实施 Task Order 和 API/ADR 接受后才可编码；本轮只优化设计与验收追踪。
