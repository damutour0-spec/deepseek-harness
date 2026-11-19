# EAAGP 设计优化：Human 独立会话启动包

- 版本：1.0
- 日期：2026-11-06
- 触发：Human 对当前设计不满意，要求手动启动会话优化设计方案
- 工作目录：`E:\work\deepseek harness`
- 代码基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 任务状态：EAAGP-001～003 保持 `REVIEW`，本轮为设计返工，不进入 QA／集成／验收
- 执行方式：Human 分别复制本文件中的提示词，启动三个独立 Architect 会话；Manager 不直接启动执行 Agent

## 1. 本轮优化目标

本轮不是继续增加说明性文字，也不是只提交评审意见。Architect 必须直接修改本领域设计包，使 Human 能按以下顺序逐条检查：

```text
业务场景
→ 参与角色与权威对象
→ 页面操作和 API
→ 数据结构与状态变化
→ 权限、审批和审计
→ 正常／拒绝／并发／恢复时序
→ 可执行反例
→ 实施切片与后续真实系统验收
```

优化后的设计必须做到：

1. **看得懂**：从一个用户场景能连续走到页面、API、对象和结果，不是分散的概念堆叠。
2. **看得全**：正常、空、加载、失败、无权限、冲突、过期、部分完成、降级和恢复均有明确表现。
3. **可实现**：字段、状态、约束、接口、错误码、事务、幂等、Migration 和共享文件责任没有关键空白。
4. **可反证**：脚本包含会失败的断言和反例，不是固定输出 PASS；现有 26 个场景不能作为设计质量完成的充分证明。
5. **可分工**：每个切片有唯一主责、输入契约、完整技术层、Demo、证据和回滚，不把共享文件冲突留给开发阶段临时发现。
6. **不越级**：设计和 `DESIGN-E0` 不冒充生产实现、真实浏览器、多节点、企业外部系统、独立 QA 或 Human 验收。

## 2. 启动安排与写入隔离

| 会话 | 主责 | 可写范围 | 启动建议 |
|---|---|---|---|
| Architect A 优化 | EAAGP-001 数字资产中心 | `.tasks/review/EAAGP-001/` 和 `validation/ast_scenarios.py` | 可与 B／C 并行 |
| Architect B 优化 | EAAGP-002 岗位和发布中心 | `.tasks/review/EAAGP-002/` 和 `validation/rbr_scenarios.py` | 可与 A／C 并行 |
| Architect C 优化 | EAAGP-003 权限与审计 | `.tasks/review/EAAGP-003/` 和 `validation/sec_scenarios.py` | 可与 A／B 并行 |

强制隔离规则：

- 同一领域不得同时运行“评审会话”和“优化会话”。若旧评审会话已经启动，先让它只提交报告并结束，或由 Human 停止后再启动优化。
- 三个优化会话可以并行，因为任务目录和领域脚本分离；不得读取或依赖另一优化会话尚未完成的临时输出。
- `validation/common.py`、`run_validation.py`、其他领域脚本和其他任务目录全部只读。
- 不修改生产源码、数据库 Migration、运行配置、证书、密钥、节点 Artifact 或企业外部系统。
- 不修改 Task Order 的状态和审批记录，不分配正式 ADR 编号，不将 ADR 改为 `accepted`，不自行关闭 C-01～C-07。
- 不启动 Full-stack 编码、独立 QA 或 EAAGP-004；不 commit、push、merge、发布或操作生产环境。

## 3. 本轮统一跨域设计约束

以下规则是本轮优化的**对齐基线**，仍属于 `proposed`，不代表 Human 已批准重大架构或权限决策。

### 3.1 Action 与身份

- Action 统一采用 `<domain>.<noun>.<verb>`。SEC 给出权威注册表；AST／RBR 提供本领域完整动作清单和旧名称映射，不自行改义。
- `read`、`consume`、`execute`、`install`、`export` 是不同动作；可见不隐含读取正文、组包、安装或执行。
- Principal 至少统一 `kind`、`subjectId`、`tenantIds`、`selectedTenantId`；Decision 至少统一 `effect`、`reasonCode`、`policyDigest`。
- 请求体、查询参数和客户端 actor 只能作为选择器，身份、租户成员和资源归属必须由服务端权威数据派生。

### 3.2 审批与幂等

- RBR 保留 Release 审批轮次的业务语义，SEC 提供通用 ApprovalRequest／Decision／ActionExecution；两者必须给出唯一关联和状态映射，不能形成两套互不相认的审批事实。
- 审批必须绑定 canonical payload、payloadHash、范围、评估／策略版本、过期和 nonce；参数或范围变化使旧审批失效，重放不得产生第二次业务副作用。
- 审批通过与业务执行成功分开记录，业务结果必须核实并可审计。
- 幂等统一 tenant／actor／method／route／key 与 requestHash；同键同载荷返回首结果，同键异载荷返回 409，进行中的同键请求不得产生双写。
- SEC 给出 canonical 和并发消费规则，AST／RBR 给出各自请求向量与持久化唯一键设计。

### 3.3 资产、构建与发布

- AST 是 AssetVersion、精确依赖和权威闭包快照的主责；RBR 冻结 RolePackage、packageDigest 和 ArtifactManifest，不能信任客户端自报闭包。
- 组包时重新执行权限检查；历史可见、历史授权或历史审批不能绕过当前授权。
- Release 受理、审批、Desired 下发、Observed 回执和实际 ready 分离；实例 ready 不自动等于 Assignment ready。
- 回滚创建可追溯的新 Release／切换记录，不删除历史；运行中 TaskRun 保持原版本，外部业务补偿独立。

### 3.4 共享与未决业务政策

- ShareGrant 必须显式、可撤销、可到期，分别列出允许动作；跨租户共享不隐含组包、安装或执行。
- 对动作集合、最长时限、敏感原文和已部署实例撤权政策，给出推荐安全默认值和 Human 决策卡；未获批准前采用默认拒绝，不擅自宣称政策已决定。
- C-01～C-07 只能记录“本领域已按统一约束修订／仍待跨域确认／仍需 Human 决策”，最终关闭由 Manager 组织。

## 4. 统一交付与返工门禁

### 4.1 必须直接更新的设计材料

每个 Architect 必须按实际影响更新本领域以下材料，不允许只新增优化报告：

| 材料 | 本轮必须达到的深度 |
|---|---|
| `architecture-design-package.md` | 场景—页面—API—对象—副作用可连续走查；权威对象和失败路径唯一 |
| `sequence-diagrams.md` | 标明参与者、前置条件、权威数据、事务写入、事件、错误、审计和恢复；正常与反例成对 |
| `data-structures.md` | 字段名、类型、必填、可空、默认值、权威来源、不可变性、敏感级别、约束和跨对象关系 |
| `data-contracts.schema.json`／`data-examples.json` | Schema、示例、文档和脚本一致；覆盖枚举、必填、未知字段、digest、租户和状态约束 |
| 状态机／权限矩阵 | 每个状态列进入条件、允许动作、退出条件、副作用和非法流转；每个权限列实际 PEP 和拒绝响应 |
| `ui-preview.md`／`ui-preview.png` | 关键页面和状态可辨认，字段与数据结构对应，操作与 API／权限对应；不能只放一张概念总图 |
| `implementation-slices.md` | 每片有唯一主责、精确文件边界、依赖、Migration、测试、Demo、回滚和共享文件顺序 |
| `acceptance-plan.md`／`verification-guide.md` | 人工走查步骤与脚本场景一一对应，明确 DESIGN-E0 与后续 E1～E3 的差距 |
| 领域场景脚本 | 正常、异常、越权、并发和恢复有真实断言；新增场景针对原先未覆盖风险，不凑数量 |
| `design-optimization-report.md` | 变更追踪、前后对比、场景矩阵、实际命令、未决决策、证据边界和优化结论 |

### 4.2 场景与脚本最低要求

- 每个 Requirement ID 必须映射到至少一个设计场景、一个界面或明确无界面理由、一个后续验收用例。
- 在现有场景基础上，每领域至少新增 **3 个有独立风险价值的反例／并发／恢复场景**，并在报告中说明原缺口、断言和对应 Requirement ID。
- 每个新增场景必须有前置、操作、预期状态、实际断言、副作用检查和失败含义；不得只验证函数返回文字。
- 运行后场景总数至少达到：AST 11、RBR 12、SEC 12；数量不是通过设计验收的充分条件。
- 脚本失败必须真实返回非零；不得捕获异常后无条件写成 PASS，不得修改断言来掩盖设计冲突。
- 优化后重新生成 `scenario-validation-report.md` 和本领域结构化 JSON 结果，保留实际执行时间。

### 4.3 优化报告固定结构

```text
1. Assignment、代码 HEAD、输入基线与实际读取文件
2. 本轮问题定义和优化目标
3. 设计变更清单：变更 ID／问题／修改文件与章节／Requirement ID／验证场景
4. 关键前后对比：原设计缺口、优化后规则、为什么可实施
5. Requirement—场景—时序—数据—UI—脚本—验收追踪矩阵
6. C-01～C-07 涉及项的本领域对齐情况及 Human 决策卡
7. 新增反例／并发／恢复场景及实际断言
8. 实际执行命令、结果、生成证据和 NOT RUN
9. 未覆盖项、残余风险和后续实施约束
10. 结论：OPTIMIZED_FOR_HUMAN_REVIEW／CHANGES_REQUIRED／BLOCKED
```

`OPTIMIZED_FOR_HUMAN_REVIEW` 只表示 Architect 完成本轮返工，不是 QA PASS、Manager 集成通过或 Human 接受。

### 4.4 每个会话退出前必须执行

```bash
python .tasks/review/validation/run_validation.py --domain <本任务ID>
git diff --check -- .tasks/review/<本任务ID> .tasks/review/validation/<本领域脚本>
```

另需检查本任务全部相对链接，并在优化报告中记录检查方法和数量。生产源码测试、DB／Migration、Fastify／API、真实浏览器、多节点、企业外部系统、独立 QA 和 Human 验收保持 `NOT RUN`。

---

## 5. 会话 A：数字资产中心设计优化

将以下完整内容复制到一个新的 Architect Agent A 会话：

```text
你是 EAAGP Architect Agent A，负责 EAAGP-001 数字资产中心设计返工。Human 对当前设计不满意。本轮不是写评审意见，而是直接优化设计文件、数据契约、时序、界面预览、实施切片和可执行场景。

工作目录：E:\work\deepseek harness
代码基线：22c4d79509de3bc2268f8c74bb01fdda362d24a5
任务：EAAGP-001；需求 REQ-AST-001～009 及 Task Order 关联需求
主交付：优化后的 EAAGP-001 全设计包和 .tasks/review/EAAGP-001/design-optimization-report.md

先阅读并遵守：
1. AGENTS.md、docs/collaboration/prompts/ARCHITECT-AGENT.md、FULLSTACK-ASSET-CENTER.md。
2. .tasks/review/DESIGN-OPTIMIZATION-LAUNCH-PACKAGES.md 第 1～4 节全部标准和跨域约束。
3. .tasks/review/EAAGP-001/task-order.md、当前目录全部设计与验证材料、docs/requirements/REQ-AST-asset-center.md 及关联需求。
4. .tasks/review/manager-integration-review.md 的 C-01、C-02、C-04～C-07。
5. 最新文档基线；核对实际 HEAD 和文件变化，不把历史目标态当成已实现。

必须重点重做或补齐：
- 选择至少一条端到端主线：创建／编辑 Draft→revision 冲突→冻结 AssetVersion→依赖闭包→Variant 物化→岗位消费→deprecated／历史引用，让页面、API、对象、权限、审计和时序连续对应。
- AssetDraft、AssetVersion、Variant、DependencyClosure、ShareGrant 的字段级契约、不可变约束、唯一键、事务边界、错误码和跨对象 digest。
- Schema／本体兼容方向、import 闭包、循环／缺失／未授权依赖、硬／弱／派生关系、partial／truncated 影响分析和禁止安全结论。
- Variant 白名单、秘密字段禁改、rebase、确定性物化、禁止直接部署和来源追踪。
- AST Action 注册清单及旧名称映射；read／consume／export 分离，ShareGrant 动作、期限、撤权和 Human 决策卡。
- 组包时重新授权的接口，权威依赖闭包快照提供给 RBR 的字段和失败行为，不信任客户端闭包。
- 目录、详情、编辑、冲突、冻结、依赖、影响、Variant 和无权限界面的关键状态；静态图必须清晰可辨认，字段与 Schema 对应。
- 每片实施的精确文件边界、共享 v1.ts／asset-production.ts／导航／Migration 顺序，以及完整 Demo 和回滚。

场景脚本只允许修改 .tasks/review/validation/ast_scenarios.py。保留有效旧场景，至少新增 3 个独立风险场景，优先选择传递闭包未授权／缺失、物化幂等与并发、冻结副作用回滚、ShareGrant 撤权或影响分析恢复等原缺口；每个新增场景映射 Requirement ID 和设计章节。

允许写入：.tasks/review/EAAGP-001/ 内设计材料和 design-optimization-report.md；validation/ast_scenarios.py；本领域命令生成的 scenario-validation-report.md 和 results/EAAGP-001.json。
禁止写入：其他任务、common.py、run_validation.py、其他领域脚本、生产代码、Migration、Task Order 状态和 ADR 接受状态。不得只交报告而不改设计。

完成后执行：
python .tasks/review/validation/run_validation.py --domain EAAGP-001
git diff --check -- .tasks/review/EAAGP-001 .tasks/review/validation/ast_scenarios.py

检查本任务相对链接并记录数量。按统一结构提交 design-optimization-report.md，逐项给出变更证据和追踪矩阵。DESIGN-E0 之外全部写 NOT RUN。不要自行进入 QA／INTEGRATION／ACCEPTED，不要开始编码。
```

## 6. 会话 B：岗位和发布中心设计优化

将以下完整内容复制到一个新的 Architect Agent B 会话：

```text
你是 EAAGP Architect Agent B，负责 EAAGP-002 岗位和发布中心设计返工。Human 对当前设计不满意。本轮不是写评审意见，而是直接优化设计文件、状态机、数据契约、时序、界面预览、实施切片和可执行场景。

工作目录：E:\work\deepseek harness
代码基线：22c4d79509de3bc2268f8c74bb01fdda362d24a5
任务：EAAGP-002；需求 REQ-RBR-001～008 及 Task Order 关联需求
主交付：优化后的 EAAGP-002 全设计包和 .tasks/review/EAAGP-002/design-optimization-report.md

先阅读并遵守：
1. AGENTS.md、docs/collaboration/prompts/ARCHITECT-AGENT.md、FULLSTACK-ROLE-RELEASE.md。
2. .tasks/review/DESIGN-OPTIMIZATION-LAUNCH-PACKAGES.md 第 1～4 节全部标准和跨域约束。
3. .tasks/review/EAAGP-002/task-order.md、当前目录全部设计与验证材料、docs/requirements/REQ-RBR-role-build-release.md 及关联需求。
4. .tasks/review/manager-integration-review.md 的 C-01～C-03、C-05～C-07。
5. 最新文档基线；核对实际 HEAD 和文件变化，不把单节点或历史证据扩展为多节点、长期或生产证明。

必须重点重做或补齐：
- 选择端到端主线：RoleDefinition 编辑→固定精确资产→RolePackage→确定性构建→最终 Artifact 评估→审批签名→灰度→暂停／失败→回滚，让页面、API、对象、状态、权限和审计连续对应。
- RoleDefinition、RolePackage、ArtifactManifest、EvaluationRun、ApprovalRound、PackageRelease、ReleaseTarget、Assignment 的字段级契约和 digest 关系图。
- canonical 规则、逐文件与整体 contentDigest、dataset／gate／runtime／evaluationBindingDigest、payloadHash 和 approvedScope 的计算示例及失效矩阵。
- ReleaseWorkflow 与 PackageRelease 状态转换表：每行列前置、actor、权限、守卫、事务写入、事件、非法流转、并发和恢复。
- RBR ApprovalRound 与 SEC ApprovalRequest／Decision／ActionExecution 的关联 ID、状态映射、nonce 消费和业务结果核实，不建立第二套孤立审批事实。
- 灰度批次算法、最小样本、观察窗、失败阈值、部分失败、样本不足、暂停恢复和下一批阻断；数值未决项给 Human 决策卡，不擅自当成已批准。
- 回滚 Release 血缘、目标兼容、重复回滚、旧 RUNNING／PENDING／新 TaskRun、Assignment 收敛和外部业务未补偿提示。
- 构建、评估、审批、发布、回滚页面的 digest、staleReasons、Desired／Observed／ready、部分失败和拒绝状态；静态图清晰且字段可追溯。
- v1.ts、approvals.ts、asset-production.ts、fleet-v1.ts、共享 UI 和 Migration 的实施顺序、完整 Demo 和回滚。

场景脚本只允许修改 .tasks/review/validation/rbr_scenarios.py。保留有效旧场景，至少新增 3 个独立风险场景，优先选择审批轮次映射／nonce 原子消费、灰度并发扩量与部分失败恢复、重复回滚与 Assignment 不收敛、canonical digest 篡改等原缺口；每个新增场景映射 Requirement ID 和设计章节。

允许写入：.tasks/review/EAAGP-002/ 内设计材料和 design-optimization-report.md；validation/rbr_scenarios.py；本领域命令生成的 scenario-validation-report.md 和 results/EAAGP-002.json。
禁止写入：其他任务、common.py、run_validation.py、其他领域脚本、生产代码、Migration、节点 Artifact、签名配置、Task Order 状态和 ADR 接受状态。不得只交报告而不改设计。

完成后执行：
python .tasks/review/validation/run_validation.py --domain EAAGP-002
git diff --check -- .tasks/review/EAAGP-002 .tasks/review/validation/rbr_scenarios.py

检查本任务相对链接并记录数量。按统一结构提交 design-optimization-report.md，逐项给出变更证据和追踪矩阵。DESIGN-E0 之外全部写 NOT RUN。不要自行进入 QA／INTEGRATION／ACCEPTED，不要开始编码或真实发布。
```

## 7. 会话 C：权限与审计设计优化

将以下完整内容复制到一个新的 Architect Agent C 会话：

```text
你是 EAAGP Architect Agent C，负责 EAAGP-003 权限与审计设计返工。Human 对当前设计不满意。本轮不是写评审意见，而是直接优化权限矩阵、身份与审批契约、数据契约、时序、界面预览、实施切片和可执行场景。

工作目录：E:\work\deepseek harness
代码基线：22c4d79509de3bc2268f8c74bb01fdda362d24a5
任务：EAAGP-003；需求 REQ-SEC-001～009 及四领域资源动作
主交付：优化后的 EAAGP-003 全设计包和 .tasks/review/EAAGP-003/design-optimization-report.md

先阅读并遵守：
1. AGENTS.md、docs/collaboration/prompts/ARCHITECT-AGENT.md、FULLSTACK-SECURITY-AUDIT.md。
2. .tasks/review/DESIGN-OPTIMIZATION-LAUNCH-PACKAGES.md 第 1～4 节全部标准和跨域约束。
3. .tasks/review/EAAGP-003/task-order.md、当前目录全部设计与验证材料、docs/requirements/REQ-SEC-security-audit.md 及关联需求。
4. .tasks/review/manager-integration-review.md 的 C-01～C-07 和 Human 待决策项。
5. 最新文档基线；核对实际 HEAD 和文件变化，不把测试 CA、模拟 OAuth 或模拟身份当成企业 E3。

必须重点重做或补齐：
- 权威 Action 注册表：覆盖 AST／RBR／SEC／MKT／Fleet／RUN 的资源、动作、主体、对象范围、允许／拒绝、实际 PEP、错误响应和审计；列出旧名称兼容映射。
- Principal／Decision 字段级 Schema：kind、subjectId、tenantIds、selectedTenantId、effect、reasonCode、policyDigest，以及服务端派生、缓存、撤权和防枚举规则。
- 从 SSO／节点认证到 PDP／PEP→业务事务→审计的连续时序；每个关键资源指出真实路由或执行点，不能只写“接入权限”。
- ApprovalRequest／Decision／ActionExecution 与 RBR ApprovalRound 的关联、canonical payload、payloadHash、nonce 原子消费、过期、撤权、重放、职责分离和业务结果核实。
- 幂等 canonical、唯一键、in_progress 并发、同键异载荷 409、历史 key 隔离测试向量，以及数据库事务和副作用一致性。
- OfflineLease 的签名信任、node／epoch 绑定、动作白名单、配额、时效、R3 fail-closed、恢复对账和无法离线即时撤权边界。
- secretRef、遥测／Provider 出口、敏感原文、metadata／raw／export 分权、审计只追加、链头外部锚点和导出再次审计。
- 权限管理、审批、租约、审计、拒绝原因、无权限和外部结果 unknown 的界面状态；静态图清晰，字段与 Schema 对应。
- expand／backfill／shadow／分域 enforce／quarantine Migration 顺序，全局认证 Hook、业务路由、共享 UI 和回滚的精确实施边界。

场景脚本只允许修改 .tasks/review/validation/sec_scenarios.py。保留有效旧场景，至少新增 3 个独立风险场景，优先选择 Action 映射混淆、审批轮次与 nonce 跨对象竞争、撤权缓存失效、唯一键 in_progress 并发、审计导出二次授权或租约恢复对账等原缺口；每个新增场景映射 Requirement ID 和设计章节。

允许写入：.tasks/review/EAAGP-003/ 内设计材料和 design-optimization-report.md；validation/sec_scenarios.py；本领域命令生成的 scenario-validation-report.md 和 results/EAAGP-003.json。
禁止写入：其他任务、common.py、run_validation.py、其他领域脚本、生产代码、Migration、证书、密钥、令牌、Task Order 状态和 ADR 接受状态。不得只交报告而不改设计。

完成后执行：
python .tasks/review/validation/run_validation.py --domain EAAGP-003
git diff --check -- .tasks/review/EAAGP-003 .tasks/review/validation/sec_scenarios.py

检查本任务相对链接并记录数量。按统一结构提交 design-optimization-report.md，逐项给出变更证据和追踪矩阵。DESIGN-E0 之外全部写 NOT RUN。不要自行进入 QA／INTEGRATION／ACCEPTED，不要开始编码或连接企业生产身份系统。
```

## 8. Human 审阅与后续门禁

三个优化会话完成后，Human 优先按每个领域的 `verification-guide.md` 和 `design-optimization-report.md` 审阅，不必先读所有文字：

1. 先看端到端主线和时序，确认业务行为是否符合预期。
2. 再看数据结构、状态机／权限矩阵和界面预览，确认字段、状态和操作是否一致。
3. 执行本领域验证命令并查看新增反例，确认脚本能够证明设计规则而不是只输出成功。
4. 查看 Human 决策卡，决定共享、审批、灰度、离线、审计和企业外部责任等政策。
5. Human 仍不满意则保持 `REVIEW`，由 Manager 按具体意见准备下一轮定向返工包，不启动 QA。

只有 Human 认为优化方向可进入正式评审后，Manager 才组织跨域对齐、回收 Full-stack／Security 评审并重新固化基线；独立 QA、EAAGP-004 和实施编码均须后续明确启动。
