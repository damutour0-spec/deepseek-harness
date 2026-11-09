# EAAGP-002 设计优化报告

- 结论：**OPTIMIZED_FOR_HUMAN_REVIEW_WITH_CROSS_DOMAIN_BLOCKERS**
- 任务阶段：REVIEW；本报告不表示 QA PASS、Manager 集成通过或 Human 接受。
- 证据上限：DESIGN-E0；E1、E2、E3 以及真实生产证据均为 NOT RUN。
- 主交付：本领域设计文件、JSON Schema/示例、静态界面预览、13 个可执行参考场景和本报告。

## 1. Assignment、代码 HEAD、输入基线与实际读取文件

- Assignment：EAAGP Architect Agent B；EAAGP-002 岗位和发布中心；Requirement IDs REQ-RBR-001～008 及 Task Order 关联需求。
- 工作目录：E:\work\deepseek harness。
- 要求代码基线：22c4d79509de3bc2268f8c74bb01fdda362d24a5。
- 实际 HEAD：22e466e36ae3949427eefa0912fcc52f4c788905；比要求基线 22c4d79509de3bc2268f8c74bb01fdda362d24a5 多一个可见提交 `docs: add EAAGP-001 studio atomic designs and specifications`，基线是实际 HEAD 的祖先。
- 实际根工作树分支为 chore/regression-ci-governance；EAAGP-002 专用 worktree `.tmp/worktrees/EAAGP-002` 仍在要求基线 22c4d79509de3bc2268f8c74bb01fdda362d24a5、分支 docs/EAAGP-002-role-release-gap-design，但该 worktree 未包含本任务 review 目录的设计/验证输入。按 Human 指定的 E:\work\deepseek harness 主工作目录处理，仅写授权路径。根工作树另有本任务范围外变更，未改写；本任务文件和场景脚本仍为未跟踪文件，未 stage、未 commit。未切分支或改 Task Order 状态。
- 输入阅读范围：根 AGENTS.md、README.md、docs/开发计划-v3.1.md、最新 docs/项目归档-2026-11-04.md；ARCHITECT-AGENT.md、FULLSTACK-ROLE-RELEASE.md、协作标准；DESIGN-OPTIMIZATION-LAUNCH-PACKAGES.md 第 1～4 节；EAAGP-002 Task Order、当前目录现存设计/验证材料；REQ-RBR-role-build-release.md 和关联 REQ-AST-002～004、REQ-SEC-002～004/006～008、REQ-FLT-003～006、REQ-RUN-002～005、REQ-EVA-002～005；manager-integration-review.md C-01～C-03、C-05～C-07；validation/common.py、run_validation.py 和原 RBR 场景报告。
- 基线边界：历史材料里的单节点/短期/目标态，不扩展成多节点、长期、企业或生产证明。未修改 Task Order、ADR 接受状态、需求文件、production code、Migration 或节点 Artifact。

主要设计证据：[架构设计包](./architecture-design-package.md)、[状态机](./release-state-machine.md)、[数据结构](./data-structures.md)、[Schema](./data-contracts.schema.json)、[示例与 digest 向量](./data-examples.json)、[时序图](./sequence-diagrams.md)、[页面预览说明](./ui-preview.md)和[静态预览图](./ui-preview.png)。

收到 Human 对“界面与 localhost:7100 差距大”的反馈后，补做了本地页面只读检查，并按实际 RoleDefinition、TaskPackageStudio、BuildArtifact、PackageRelease、Approval Center、Unified Deployment 组件返工 UI 规格和预览。检查覆盖导航、列表/详情结构和当前可见/可用交互；没有点击创建、审批、下发、暂停或其他写操作，也不把一次页面读取当成完整 E1 功能验收。

## 2. 本轮问题定义和优化目标

原包已描述对象和状态，但主线跨越页面、API、RolePackage/Artifact/Evaluation、SEC 审批事实、Fleet Assignment 和回滚时仍有对接空白。主要缺口是：字段与 digest 互相绑定不足；ApprovalRound 容易被误解成第二审批权威；状态转换表缺逐边事务/并发/恢复条件；灰度数值和样本门槛可能被示例数值误当作已批准；Desired、Observed 与 ready 在页面上缺少来源区分；共享文件顺序与真实 Demo 回退未闭环；原九个场景没有覆盖审批 nonce 原子消费、并发扩量恢复和重复回滚不收敛。

本轮把“RoleDefinition 编辑→精确依赖冻结→确定性构建→最终 Artifact 评估→SEC 审批与签名→灰度/暂停→独立回滚 Release→Assignment 收敛”连成可追踪设计。收到界面反馈后确认旧 `ui-preview.png` 是脱离现有壳层的概念卡片，不足以指导基线内的子功能实现；已改为沿用 localhost:7100 导航、组件骨架和页面分栏，明确区分现有能力、增量设计、尚未接入 API。数值未决项保持 null 和 fail-closed；模拟值明确为 DESIGN-E0 fixture。

## 3. 设计变更清单

| 变更 ID | 原问题 | 修改证据 | Requirement IDs | 验证场景 |
|---|---|---|---|---|
| OPT-01 连续主线 | 页面/API/权威对象/审计分散 | architecture §16；SEQ-RBR-01～06；基线内 UI-01～08；现有 /api/v1 保留并标新接口 | RBR-001～008 | RBR-01～13 中相应场景 |
| OPT-02 字段和 digest 图 | 各 digest 有公式但缺具体可复算输入、关联 ID 与失效规则 | data-structures §2、§3～6；Schema/Examples；architecture §17；10 个向量独立复算 | RBR-002～006、EVA-002/004 | RBR-01、02、09、13 |
| OPT-03 逐边状态机 | Workflow/Release 转换缺 actor、PEP、事务、事件、并发、恢复完整列 | release-state-machine §12.1～12.5；包含 Workflow 与 PackageRelease 转移 | RBR-003～008、RUN-004、FLT-003/004 | RBR-04～08、11、12 |
| OPT-04 SEC 单一审批事实 | Round 与 Request/Decision/ActionExecution 可能形成两套事实 | architecture §18、SEQ-RBR-02、data-structures §2.6/2.8、审批 Schema 和 payload | RBR-006、SEC-004/008 | RBR-03、10 |
| OPT-05 灰度失败关闭 | 未决数字、样本不足、部分失败和恢复顺序不清 | architecture §19；state §12.4；UI Release Console；acceptance §13～14 | RBR-007、EVA-003/005、FLT-003/004 | RBR-04、11 |
| OPT-06 回滚收敛 | 回滚对象血缘、重复操作、Assignment drift 和业务补偿边界空白 | architecture §20；SEQ-RBR-05；UI Rollback；data-structures §6.1 | RBR-008、FLT-005/006、RUN-002/003/005 | RBR-07、12 |
| OPT-07 权限与 Action | 旧名语义不清，read/consume/download/execute 易混用 | architecture §9.1 Action registry proposal；API/PEP 拒绝规则 | SEC-002/003、RBR-001/006/007 | RBR-03/04/10；其余列为 E1/E2 |
| OPT-08 实施责任与 Demo | v1.ts、审批、AST、Fleet、共享 UI/Migration 易并行冲突 | implementation-slices §9/9.1；逐片完整技术层、Demo 和回退 | RBR-001～008、Task Order 关联需求 | 场景映射表与后续 E1～E3 验收 |
| OPT-09 原缺口反例 | 九个场景不能证明并发、nonce 和收敛风险 | rbr_scenarios.py 保留 RBR-01～09，新增 10～13；生成本领域验证结果 | RBR-001/002/006/007/008 及 SEC/FLT/RUN/EVA 关联 | RBR-10～13 |
| OPT-10 协议对齐 | C-01～03/05～07 未贯穿 RBR 草案 | architecture §9.1/18；data-structures §6；ADR §10；实现顺序 | C-01～03、C-05～07 | RBR-08/10/13；跨域 E1 未运行 |
| OPT-11 基线界面与子功能 | 旧 UI 预览是五张概念状态卡，不映射真实导航、页面结构、列表/详情或当前控件；已有能力与提案混写 | UI-01～08 逐屏沿用真实平台框架；`ui-preview.md` 每个页面列出现有行为/增量动作/API/阻断；`render-ui-preview.ps1` 可复现静态稿 | RBR-001～008 及关联 AST/SEC/FLT/RUN/EVA | DESIGN-E0 人工图审；无真实交互测试 |

## 4. 关键前后对比

| 原设计缺口 | 优化后规则 | 为什么可实施 |
|---|---|---|
| 冻结 RolePackage 时闭包和编辑 revision 的竞争边界不明确 | If-Match/expectedRevision；AST 返权威 closureSnapshot、dependencyDigest 和授权 receipt；freeze 原子固定字段 | stale revision/未授权 closure 返回冲突/拒绝；RBR-13 验证不存在撕裂快照，E1 DB 并发仍待验 |
| Artifact 只展示一个整体摘要 | 逐文件 raw bytes objectDigest，规范路径和排序；完整 Manifest 去掉自身 contentDigest 后哈希 | 10 个确定性向量可手算/重算；篡改、缺文件、路径别名会在评估前拒绝 |
| Evaluation 可能沿用到另一个 Artifact 或版本 | datasetDigest、gateDigest、runtimeVersion、baselineDigest 与 contentDigest 输入 evaluationBindingDigest | 每次 EvaluationRun 只针对最终产物；任一绑定变化使旧结果 stale |
| RBR ApprovalRound 可与 SEC 决策脱节 | SEC ApprovalRequest/Decision/ActionExecution 是唯一事实；RBR 仅保存 request/decision/execution 关联和状态投影 | payloadHash 固定 scope、ID、策略、expiry、nonceHash；并发 consume 使用唯一 nonce 与 receipt |
| APPROVED 容易被 UI 解释为已部署/ready | 审批、签名、Desired、Observed、Fleet.ready、任务执行结果分段显示 | 每个页面显示权威来源、digest、staleReasons、error/blockers 和时间线 |
| 灰度策略可能凭示例值继续执行 | stage bps、min samples、window、失败数/率字段全部作为 Human 决策；未决定为 null、fail-closed | 未完成政策不能创建下一批；只重试失败 Target 后重新开始观察和 Gate |
| 回滚可能原地改旧 Release 或提前宣布收敛 | 创建新 rollback PackageRelease，source/target 血缘和独立审批；source 保持暂停至 Assignment 对目标 digest 收敛 | 幂等键、active pair 唯一约束、epoch 回执、旧 RUNNING/PENDING/new TaskRun 规则可独立实现 |
| Migration/共享路由到开发阶段才排冲突 | SEC approvals → AST asset-production → Fleet fleet-v1 → RBR service/v1.ts 注册 →共享 UI → migrations.mjs 最后登记 | 每个共享文件单主责串行；域内 SQL additive expand；完整 Demo 和代码回退逐片列出 |
| UI 概念稿另起产品壳层，无法指导已跑通基线的功能细化 | 沿用现有导航、PageHeading、Metrics、列表/详情、五阶段工作台和右侧血缘栏；在这些容器内增加结构化精确资产选择、manifest/evaluation、SEC 决定、批次、rollback/Assignment 子页 | 页面位置对应已存在的 `RoleReleasePages.tsx`、`TaskPackageStudio.tsx`、`GovernanceChainPages.tsx`、`DeploymentsPage.tsx`；没有把新增 API/状态说成当前已运行 |

### Digest 示例的复算结果

data-examples.json 包含原始字节 base64。单独复算得到：packageDigest sha256:c81ce7cd…a39ed22；两个逐文件摘要 sha256:50b3f58b…40dbdea0、sha256:ce1d862b…4c7c389a；contentDigest sha256:5b0e982c…0692e827；datasetDigest sha256:214beeac…f3038579；offline gateDigest sha256:8f71a457…dfef448ae；evaluationBindingDigest sha256:3a77c2f8…b4f889d6；selectorDigest sha256:936d04d5…62aa8ce6；含 onlineGateVersionId/Digest 的 rolloutPolicyDigest sha256:ffebe007…d4230e073；payloadHash sha256:08ef4a53…ac8a7f7f。上游资产/数据集/gate 内容是合成外部引用，不在本仓库提供真实内容；签名标记 UNKNOWN。digest 的完整 64 位值及计算输入见示例 JSON。

## 5. Requirement—场景—时序—数据—UI—脚本—验收追踪矩阵

| Requirement ID | 设计场景／时序 | 数据契约 | UI | DESIGN-E0 脚本 | 后续验收计划 |
|---|---|---|---|---|---|
| REQ-RBR-001 | §16 step 1 edit/CAS；SEQ-RBR-01 | data §2.1 | UI-01 RoleDefinition | RBR-13 | RBR-001-N01/C01/I01 |
| REQ-RBR-002 | §16 step 2 exact freeze；SEQ-RBR-01 | data §2.2、§17 | UI-01/02 | RBR-09/13 | RBR-002-N01/X01/X02/A02 |
| REQ-RBR-003 | §16 step 4 deterministic build；SEQ-RBR-01 | data §2.3/2.4 | UI-02/03 | RBR-01 | RBR-003-N01/X01/S01/F01 |
| REQ-RBR-004 | §16 step 4 manifest verify；SEQ-RBR-06 | data §2.4、§17.1 | UI-03 BuildArtifact | RBR-01/09 | RBR-004-N01/X01/S01 |
| REQ-RBR-005 | §16 step 5 final eval binding；SEQ-RBR-01 | data §2.5、§17.4 | UI-03/04/05 | RBR-02/09 | RBR-005-X01～X04 |
| REQ-RBR-006 | §16 steps 6–7 SEC approval；SEQ-RBR-02 | data §2.6/2.8、§18 | UI-04/05 | RBR-03/10 | RBR-006-A01/A02/C01 |
| REQ-RBR-007 | §16 steps 8–9 batch/pause/resume；SEQ-RBR-03/04 | data §2.7、state §12 | UI-04/06 | RBR-04/05/06/11 | RBR-007-R01～R07/G01/P01/P02 |
| REQ-RBR-008 | §16 step 10 rollback lineage；SEQ-RBR-05 | data §2.7、architecture §20 | UI-04/07/08 | RBR-07/12 | RBR-008-C01/T01～T03/R01 |
| REQ-AST-002 | 精确资产冻结；SEQ-RBR-01 | RolePackage asset refs、dependencyClosureSnapshotId | UI-01/02 | RBR-13 | RBR-002-N01/A02/I02 |
| REQ-AST-003 | 禁 latest/deprecated；SEQ-RBR-01 | AssetVersion ID/contentDigest in RolePackage | UI-02 | RBR-09/13 | RBR-002-X01/X03 |
| REQ-AST-004 | Tool Schema/secretRef/风险 | data §2.1/2.2、build contract | UI-02/03 | secret scan NOT COVERED by script | RBR-003-S01/X01 |
| REQ-SEC-002 | Subject/Resource/Action/Context PEP | Principal/Decision + Action registry §9.1 | UI-01/05/06 | RBR-03/10 (scope only) | RBR-SEC-002-A01 |
| REQ-SEC-003 | 人员/Node identity 分离 | Assignment/Observed actor source | UI-06/08 | Node identity NOT COVERED | RBR-SEC-003-A01 |
| REQ-SEC-004 | payloadHash/expiry/nonce/replay | ApprovalRound↔SEC IDs；data §2.6；arch §18 | UI-05 | RBR-03/10 | RBR-SEC-004-A01 |
| REQ-SEC-006 | secretRef only、扫描 fail-closed | RolePackage refs、Artifact/log contract | UI-02/03 | secret scanning NOT COVERED | RBR-SEC-006-S01 |
| REQ-SEC-007 | supply-chain/signature verification | ArtifactManifest/ReleaseSignature；UNKNOWN fails closed | UI-03/05 | RBR-01/09 digest only; key trust NOT COVERED | RBR-SEC-007-S01 |
| REQ-SEC-008 | append-only audit and correlation | ReleaseOperation/Outbox/Audit + SEC execution IDs | UI-04/05/06/07/08 | RBR-08/10/12 (reference model) | RBR-SEC-008-A01 |
| REQ-FLT-003 | Assignment scheduling authority | data §2.7 Assignment | UI-02/06/08 | RBR-04/11/12 | RBR-FLT-003-R01 |
| REQ-FLT-004 | Desired/Observed/ready derivation | data §2.7 Target projection | UI-06/08 | RBR-04/11 | RBR-FLT-004-R01 |
| REQ-FLT-005 | idempotent activation/rollback | Observed epoch/sequence, rollback target | UI-06/07/08 | RBR-12 | RBR-FLT-005-R01 |
| REQ-FLT-006 | Capability/compatibility gate | Assignment capabilityDigest + target compatibility | UI-06/07 | RBR-04/12 | RBR-FLT-006-C01 |
| REQ-RUN-002 | TaskRun pins versions | taskRun release/artifact/runtime references | UI-07/08 | RBR-06/07/12 | RBR-RUN-002-T01 |
| REQ-RUN-003 | scheduler scope/assignment/capability filtering | approvedScope + Assignment readiness | UI-06/08 | RBR-04/12 (scope/readiness only) | RBR-RUN-003-T01 |
| REQ-RUN-004 | async state commands/reconciliation | Operation/revision/receipt | UI-04/06/08 | RBR-06/08/11 | RBR-RUN-004-C01 |
| REQ-RUN-005 | retry creates new TaskRun | TaskRun lineage in rollback contract | UI-07/08 | RBR-12 (new task pins target) | RBR-RUN-005-T01 |
| REQ-EVA-002 | dataset/versioned inputs | EvaluationRun datasetVersionDigest/inputSnapshotDigest | UI-03 | RBR-02/09 | RBR-EVA-002-D01 |
| REQ-EVA-003 | Gate/risk/sample policy | gateDigest + pending Human thresholds | UI-03/06 | RBR-11 | RBR-EVA-003-G01 |
| REQ-EVA-004 | Evaluation final Artifact binding | evaluationBindingDigest | UI-03/04/05 | RBR-02/09 | RBR-EVA-004-X01 |
| REQ-EVA-005 | online sample/window/insufficient evidence | ReleaseBatch window/sample/decision | UI-04/06 | RBR-11 | RBR-EVA-005-G01 |

场景脚本没有覆盖真实 SEC PEP、Node identity、secret scanner、cryptographic key trust、append-only DB 和真实运行时；表内明确标为 NOT COVERED，要求在 acceptance-plan.md 中以 E1/E2 用例补证，不把参考模型 PASS 扩大成系统验收。

## 6. C-01～C-03、C-05～C-07 对齐及 Human 决策卡

| 项 | 本轮处理 | 状态 |
|---|---|---|
| C-01 | 文内候选 Action 改为三段名并标明未注册；共享 action registry 和候选/旧名接受映射不存在 | OPEN / BLOCKED：等待 SEC/Manager 唯一 registry 与映射 |
| C-02 | JSON 主体改为 human/node/service/runtime 与 subject 字段；SEC 授权 Decision.decisionId/effect 和 ApprovalDecision.id 分开映射 | OPEN / BLOCKED：共享 Principal/Decision schema 与跨域拒绝语义待定 |
| C-03 | SEC request/decision/execution 的字段、ID 双向关联、状态及 nonce 消费边界对齐当前 SEC schema；payloadHash 同步重算 | OPEN / BLOCKED：SEC MGR-SEC-01/02 与事务/receipt 拓扑未解决 |
| C-05 | 唯一键明确为 tenant_id+actor_kind+actor_id+method+route_template+idempotency_key 六段；requestHash 另存 | OPEN / BLOCKED：共享 middleware、canonical bytes 与向量 JSON 缺失 |
| C-06 | 只把 AST 当前七个字段当来源；closureSnapshotId、Knowledge/compatibility/ACL 等映射逐项标为未提供并阻断冻结 | OPEN / BLOCKED：等待 AST schema 扩展或接受权威关联映射 |
| C-07 | SEC approvals → AST asset-production → Fleet fleet-v1 → 隔离 RBR service/v1.ts 注册 →共享 UI → migrations.mjs 登记；单写入人串行 | DESIGN_ALIGNED；仅表示设计顺序一致，不是编码/Migration 授权 |

Human 决策卡：cumulativeStagesBps/首批规模、minSampleSize、observationWindowSeconds、maxFailureCount/failureRateThresholdBps、失败率分母/去重/重试分类、紧急 pause/rollback 双人规则、Pause Desired/旧 PENDING 策略、rollback Evaluation applicability 和外部业务补偿责任均未决。推荐默认 fail-closed；字段保持 null，humanDecisionStatus=PENDING_HUMAN_DECISION。RBR-11 的 1/0 测试值只在 fixtureOnly 模型中使用，不写作业务批准值。

## 7. 新增独立风险场景及断言

- **RBR-10 审批轮次映射/nonce 原子消费**（REQ-RBR-006、SEC-004/008；architecture §18、SEQ-RBR-02）：SEC Request status/ID 与 Round 投影不一致即失败关闭；transaction abort 后 nonce、ActionExecution、Outbox、业务 side effect 均为零；两并发消费者恰一成功、一 nonce replay；最终只有一个 ActionExecution、一个 Outbox 和一个副作用。
- **RBR-11 灰度并发扩量/部分恢复**（REQ-RBR-007、FLT-003/004、EVA-005；architecture §19、SEQ-RBR-03）：两个不同幂等键竞争同 revision 只建一个新批；部分成功目标保留，失败目标使 release PAUSED、下一批未创建；null Human policy 得到 POLICY_UNDECIDED；失败目标修复后必须新 Gate 才能建下一批。微型 Gate 值标 fixtureOnly。
- **RBR-12 重复回滚/Assignment 不收敛**（REQ-RBR-008、FLT-003/005、RUN-002/004；architecture §20、SEQ-RBR-05）：同键同 hash 返回原 rollback Release；竞争活动 source/target/scope 被拒；Observed drift 不允许 rollback ACTIVE/source SUPERSEDED；RUNNING 固定原版本，旧 PENDING fail-closed；只有目标 digest 收敛后新 TaskRun 才使用 rollback target。
- **RBR-13 RoleDefinition freeze CAS**（REQ-RBR-001/002、AST-002/003/004；architecture §16 steps 1–2、SEQ-RBR-01）：并发保存与冻结只有完整 revision 7 快照或 stale revision 冲突，不会混合 revision；冻结后编辑不改变 packageDigest；无 AST closure 授权不创建 RolePackage。

原 RBR-01～09 九个场景继续存在：Manifest 路径/摘要、evaluation binding stale、审批职责分离和 scope、Fleet ready、非法状态边、pause/RUNNING/PENDING、rollback/补偿、幂等、digest 职责。RBR-06 的新任务/旧 PENDING 断言使用明确布尔值和状态检查，移除了恒真表达式。

## 8. 实际命令、结果、生成证据和 NOT RUN

本轮最终实际运行：

    python .tasks/review/validation/run_validation.py --domain EAAGP-002

结果：退出码 0；Schema 4/4；RBR 场景 13/13 PASS；最终运行时间 `2026-11-06T17:14:40+08:00`，证据级别 `DESIGN-E0`。一次中间运行曾因旧的 approvalHashPrefix Schema const 报错，更新为当前 canonical 规则后最终运行通过。报告由命令写入 [scenario-validation-report.md](./scenario-validation-report.md)，结构化结果写入 [EAAGP-002.json](../validation/results/EAAGP-002.json)。

独立重算 `data-examples.json` 的 10 个 digest 向量全部一致：2 个原始文件字节摘要，以及 package/content/dataset/gate/evaluationBinding/selector/rolloutPolicy/payload digest；payloadHash 为 `sha256:08ef4a5380055d945baeb1cfe1f48a235ca04f76ad9e87242f549217ac8a7f7f`。

实际运行 `.tasks/review/EAAGP-002/render-ui-preview.ps1` 并打开 PNG 逐屏检查：8 个视图沿用当前控制台外框，字段和按钮文字可见；RolePackage 冻结页显示 `C06_CONTRACT_INCOMPLETE`、缺失权威字段并禁用冻结/构建入口，和 ui-preview.md 一致。动态指标快照与合成记录/状态的区别在 ui-preview.md §1 标明。只读查看 `localhost:7100` 的 6 个页面和现有组件源码，用来锚定功能边界；没有触发任何写操作。此浏览器走查不是 UI 自动化验收，E1 的流程、网络/API 结果、权限、响应式和可访问性仍为 NOT RUN。

Relative link 检查：扫描 EAAGP-002 目录所有 Markdown 文件中的 inline relative links（排除外部链接和纯 fragment，去 query/anchor 后相对于源文件解析），共 173 条，0 条断链。

实际执行的差异检查：

    git diff --check -- .tasks/review/EAAGP-002 .tasks/review/validation/rbr_scenarios.py

实际命令退出码为 0。工作树将 EAAGP-002 设计包和 `rbr_scenarios.py` 显示为 untracked，因此 `git diff --check` 对其本身没有逐行检查作用。另对授权范围内 19 个文本文件执行 UTF-8、末尾换行、BOM、尾随空白检查及 JSON parse，0 个问题；没有 stage 文件。目录另含已逐屏打开检查的静态预览 PNG。

以下全部 **NOT RUN**：生产源码测试、PostgreSQL/DB Migration、Fastify/API 集成、对象存储故障、真实浏览器、真实 SEC PEP/签名 CA、真实 Fleet/Runtime、两个以上节点灰度或回滚、真实模型、企业身份/微信/企业 CA、真实外部业务补偿、长期 soak、E3 生产准入、独立 QA、Manager 集成验收、Human 业务验收。

## 9. 未覆盖项、残余风险和后续实施约束

1. Schema 和 Python 场景是提案参考模型。E0 通过不证明生产代码、DB 约束、并发隔离、签名或浏览器已实现。
2. SEC 与 RBR 共库或跨服务拓扑、SEC MGR-SEC-01/02 与 nonce/receipt 一致性仍未由 Manager/SEC 选择；C-03 保持 OPEN/BLOCKED。
3. 生产级 digest/signature 仍需要规范实现、独立语言互操作向量、真实 key rotation/revocation 和至少两个真实节点验证。
4. 当前旧 API 与本文新 command endpoint 需由获批 Developer Task Order 落实兼容/废弃策略。
5. Task Order 关联需求的权限、秘密扫描、签名信任、Node identity、scheduler 和 append-only audit 在 RBR 场景脚本中部分未覆盖；验收计划已逐项列 E1/E2 补证。
6. EAAGP-002/task-order.md、协作状态、ADR 接受记录、production code 和 Migration 未改；没有开始编码、QA、集成或真实发布。

### 9.1 Manager 初审反馈与返工记录

| 初审发现 | 已完成修正 | 当前状态 |
|---|---|---|
| data-structures.md 原稿只有 §6，报告引用的 §2.1～§2.8 不存在 | 补齐连续 §1～§6；增加 RoleDefinition、RolePackage、ArtifactManifest、EvaluationRun、ApprovalRound/SEC、PackageRelease、Batch/Target、Assignment 字段合同、digest 关系图与失效矩阵 | 已修正；各报告/场景的章节锚点现可定位 |
| ApprovalRound 字段名和状态与 Schema／示例不一致 | 统一采用 `packageReleaseId`、`canonicalPayload`、SEC request/decision/actionExecution ID 投影；明确 SEC 唯一事实、状态映射与 `CONSUME_PENDING`，Schema enum 同步 | 已修正；RBR-10 和 Schema 检查通过 |
| completion report 的 8 文档／130 链接等旧结果未标历史 | 将 §4.2 标记为初次提交历史快照；最新验证和链接数量移至当前补充，Task Order 保持只读 | 已修正；Task Order 状态仍为 REVIEW |
| ArtifactManifest 的 objectRef 在架构与 Schema 冲突 | 严格 Manifest.files 仅保留 path/objectDigest/size/mediaType；objectRef、sourceProvenance 和扫描报告放到外部存储/构建证据索引，不进入 contentDigest | 已对齐 Schema `additionalProperties=false` |
| EvaluationRun 输入字段与 PASSED 状态混淆 | 架构字段改为 Schema 的 inputSnapshotDigest、gatePolicyDigest、gateDigest 等；status=COMPLETED 与 gateDecision=PASSED 分开；指标定位属于 EVA 外部证据服务 | 已对齐 Schema 与示例 |
| ReleaseBatch 字段命名和批次从 0/1 编号冲突 | 统一 packageReleaseId、candidate/target Assignment 集与 digest、cumulativeTargetBps、online Gate version/digest；Schema/示例同步 Gate 字段并重算 rolloutPolicyDigest/payloadHash；批次实体从 1 连续编号；部分成功使用 status=BLOCKED 并由 ReleaseTarget 推导 | 已对齐架构、Schema、状态机与时序；验证复跑通过 |

第三轮 Manager 复核结论为 CHANGES_REQUIRED：C-01～C-06 的共享 Action/Principal/Decision/ApprovalRequest/idempotency/AST 合同仍有跨域阻断。下表 9.2 记录本轮 RBR 本域对齐；修订后的包将重新提交 Manager 复核。此处不代表 Manager 接受、QA PASS、INTEGRATION、ACCEPTED 或 Human 业务验收。

### 9.2 Manager 第三轮复核与本轮 RBR 对齐

第三轮复核状态是 **CHANGES_REQUIRED**。复核指出 SEC/AST 的最新共享契约与 RBR 草案仍不一致；本轮仅更新 EAAGP-002 可写范围，未修改 SEC/AST 设计、Manager review 文件或 Task Order。

| Manager 发现 | EAAGP-002 本轮修正 | 跨域状态 |
|---|---|---|
| C-01：Action 必须满足 `<domain>.<noun>.<verb>`；共享唯一 registry 缺失 | 架构 Action 名全部收敛到三段候选名；显式标为候选、未注册；`resourceRef`/`dataScope` 用于审批资源/范围上下文 | OPEN / BLOCKED，等待 SEC/Manager registry 和别名接受 |
| C-02：Principal kind 与授权 Decision 字段映射不一致 | Schema/示例主体改为 `human/node/service/runtime` 与 `*SubjectId`；明确授权 `Decision.decisionId/effect` 映射到 RBR 审计，而 ApprovalDecision.id 单独投影 | OPEN / BLOCKED，共享 schema 和拒绝语义待定 |
| C-03：RBR SEC 审批形状与 SEC Schema 不一致 | `secApprovalRequest`、`secAuthorizationDecision`、`secApprovalDecision`、`actionExecution` 和 `resourceRef` defs 直接对齐当前 SEC `$defs`；Round ID 双向关联、SEC 大写状态、nonce/receipt 权威边界对齐；payloadHash 改按共享 canonical payload 复算 | OPEN / BLOCKED，SEC MGR-SEC-01/02 与事务/receipt 拓扑未解决 |
| C-05：共享幂等键遗漏 actor kind | 全文改为 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段；requestHash 明确为独立载荷指纹，不进入唯一键 | OPEN / BLOCKED，公共 middleware、canonical bytes 和跨域向量仍缺 |
| C-06：AST 当前闭包响应不含 RBR 所需快照字段 | 新增 AST→RBR 字段映射表，现有字段与待补字段分开；缺 closure/ACL/Knowledge/compatibility 权威证据时冻结阻断；`dcs_demo_001` 标明仅为 DESIGN-E0 fixture | OPEN / BLOCKED，等待 AST schema 扩展或被接受的权威关联映射 |
| 术语校正：scope 上下文与 Evaluation 通过态 | Action 审计上下文显示 `resourceRef`/`dataScope`；评估守卫写成 `status=COMPLETED && gateDecision=PASSED && applicability=CURRENT` | 已在本域文字和数据契约对齐 |

第三轮修订后曾提交第四轮 Manager 复核；其结论和后续对齐记录见 §9.3。C-07 仅为 DESIGN_ALIGNED；Task Order 仍为 REVIEW，所有跨域 blockers 等待共享负责人决定。

### 9.3 Manager 第四轮复核与第五轮提交前修正

第四轮只读复核结论为 **CHANGES_REQUIRED**。复核肯定了本域 C-01/02/05/06 的大部分对齐和 SEC Schema 逐对象一致性，但指出以下本域修正；同时 C-03 的 SEC/RBR 事务拓扑及 C-01～C-06 的跨域依赖仍开放。本轮据此修订后提交第五轮复核，不把提交视为 Manager 接受。

| 第四轮发现 | 本轮修正 | 证据与剩余状态 |
|---|---|---|
| ApprovalRound 示例为 `CONSUMED`，但 SEC ActionExecution 仍 `RUNNING` 且无业务 receipt | 示例改为 RBR 投影 `CONSUME_PENDING`；`secActionExecutionId=null`，待 SEC receipt 和 RBR Release CAS 核实后再转 `CONSUMED` | architecture §18.2～18.4、data-examples.json；SEC 仍是唯一 nonce/执行事实，事务/receipt 拓扑 BLOCKED |
| `WAITING_FOR_SAMPLE` 被误示为持久化 ReleaseBatch.status | 保留状态枚举；窗口开启且样本不足时持久化 `EVALUATING` 并由 UI 派生显示标签，窗口到期仍不足时持久化 `BLOCKED` + `INSUFFICIENT_EVIDENCE` | architecture §19.2、ui-preview.md、sequence-diagrams.md；Schema 无 `WAITING_FOR_SAMPLE` |
| data-structures §2.6 把 SEC identity 字段笼统写作 `subjectId` | 明确请求人、审批人、执行人的外部 JSON 字段分别为 `requesterSubjectId`、`approverSubjectId`、`executorSubjectId` | data-structures.md §2.6；SEC Schema 字段名可逐一对应 |
| architecture §15.1 的 AST 闭包字段与当前 AST 权威响应冲突 | 将该段标为 C-06 目标契约提案且未被接受；当前字段仍以 §4.2/data-structures §2.2 为准，缺扩展/权威关联响应时返回 `C06_CONTRACT_INCOMPLETE` | architecture §15.1；C-06 保持 OPEN / BLOCKED |
| 发布算法使用不存在于 Schema 的 `scopeSnapshotDigest` | 删除该独立术语；明确 `approvedScope.selectorDigest` 固定规则，`candidateSnapshotDigest` 固定每个批次解析出的候选全集 | architecture §19.1 与 data-structures §2.7 / Schema `releaseBatch` 同名；无独立 `scopeSnapshotDigest` 字段 |

第五轮复核包保持 C-01～C-06 为 OPEN/BLOCKED，C-07 为 DESIGN_ALIGNED；Task Order 维持 REVIEW。除 DESIGN-E0 外全部 NOT RUN。

后续实施至少要等 Manager 解决 C-01～C-07 依赖、SEC/AST/Fleet/EVA 接受字段/Action/receipt 契约、Human 决定灰度/紧急回滚策略，并另行审批正式 Full-stack Task Order。各切片按 implementation-slices.md §9/9.1 顺序完成，不能由本报告直接开工。

## 10. 结论

本轮已直接优化 EAAGP-002 主设计包、状态机、字段 Schema/示例、时序、沿 localhost:7100 基线重绘的八个 UI 子功能预览、实施切片、验收追踪和场景验证，并将第四轮本域修正纳入第五轮 Manager 复核包。目标链路已从 RoleDefinition 追踪到 Artifact、SEC 审批、灰度、Assignment/TaskRun 与 rollback Release；但按当前 AST Schema，RolePackage freeze 会因 C-06 缺少闭包/ACL/Knowledge/compatibility 权威字段而失败关闭，相关跨域项仍 OPEN/BLOCKED。设计交付可供 Human 查看，结论为 **OPTIMIZED_FOR_HUMAN_REVIEW_WITH_CROSS_DOMAIN_BLOCKERS**。

该结论仅指 Architect 设计返工完成，不表示 Manager 接受或跨域接口可执行。除 DESIGN-E0 外所有实现、环境和验收阶段均为 NOT RUN；任务维持 REVIEW，不进入 QA、INTEGRATION 或 ACCEPTED。
