# EAAGP-002 Task Completion Report

- 任务：岗位和发布中心详细设计差分与实施切片
- 角色：Architect Agent B
- 要求基线提交：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`；执行时实际 HEAD：`22e466e36ae3949427eefa0912fcc52f4c788905`（前者为祖先，之间有一条 EAAGP-001 设计提交）
- 分支：`docs/EAAGP-002-role-release-gap-design`
- 报告状态：**已提交 Manager 设计评审；按反馈返工并再次提交；目标设计、ADR、实现和验收均未获批准**
- 代码测试：`NOT RUN`
- QA 独立验收：`NOT RUN／未进行`
- Manager 集成验收：设计复核第四轮为 CHANGES_REQUIRED；本轮本域修正已提交第五轮复核；集成验收 `NOT RUN／未完成`
- Human 最终业务验收：`NOT RUN／未进行`

## 1. 实际完成

1. 对 REQ-RBR-001～008 建立 8/8 现状矩阵，逐项记录状态、实际读取路径、E0–E3 证据口径、差距和未复验项。
2. 核对 RoleDefinition／RolePackage、Compiler／Artifact、技术评估、审批签名、Release、Assignment／Observed、TaskRun、Console、Migration 和相关测试／脚本。
3. 补查 `chain-smoke.mjs`、`asset-production-formal.mjs`、`validate-role-package-studio.mjs`，确认其分别提供 E1／E2／浏览器测试资产，但本任务没有执行。
4. 形成不可变内容、完整 digest、独立审批轮次、双状态机、多节点批次、Assignment 权威、新 rollback Release 和外部补偿边界的目标设计。
5. 形成六个 Full-stack 串行切片，每片具有唯一主责、完整技术层、依赖、Demo、完成门禁和实施回滚。
6. 形成 REQ／AC-06～16 追踪的正常、异常、越权、并发、Migration、浏览器、实机、回滚和补偿验收计划。
7. 形成六项 `proposed` ADR 草案和六组跨域契约草案；正式 ADR 编号均写“待 Manager 分配”。

## 2. 交付文件

| 文件 | 内容 | 状态 |
|---|---|---|
| [current-state-matrix.md](./current-state-matrix.md) | REQ-RBR 8/8 现状证据矩阵 | 待评审 |
| [gap-analysis.md](./gap-analysis.md) | P0～P2 差距、专项分析和跨域依赖 | 待评审 |
| [architecture-design-package.md](./architecture-design-package.md) | 对象、不变量、API、Schema、数据、状态、时序、权限、UI、非功能和方案比较 | 待评审 |
| [release-state-machine.md](./release-state-machine.md) | Workflow／Release 分离、合法／非法流转、并发、灰度、暂停恢复和回滚 | 待评审 |
| [implementation-slices.md](./implementation-slices.md) | S0～S5 Full-stack 切片、唯一主责、共享文件顺序、Demo 和回滚 | 待评审 |
| [acceptance-plan.md](./acceptance-plan.md) | E0–E3、REQ／AC 追踪、Migration、浏览器、实机、回滚和补偿 | 待执行 |
| [adr-contract-drafts.md](./adr-contract-drafts.md) | 全部 proposed 的 ADR／契约草案 | 待 Manager 编号和评审 |
| [task-completion-report.md](./task-completion-report.md) | 实际完成、证据、未覆盖项、风险和回滚 | 本文件 |

## 3. 关键设计结论

1. 当前已有主链只能证明窄范围能力：精确资产子集、中心编译、技术检查、窄 payload 签名和单 Assignment 收敛；REQ-RBR-001～008 均不能完整关闭。
2. RolePackage 和 BuildArtifact 必须不可变，packageDigest／contentDigest 必须覆盖完整语义和实际产物内容。
3. EvaluationRun 与 ApprovalRound 分别固定 evaluationBindingDigest 和 payloadHash；Artifact、dataset、gate、runtime、scope、policy 或有效期变化不得沿用旧结论。
4. ReleaseWorkflow 管理准备过程，PackageRelease 管理审批后发布；命令受理、审批通过、Assignment Desired、Observed 回执和 ready 是五种不同事实。
5. 灰度以冻结批次和 Assignment 目标为准；样本不足、部分失败和 drift 默认阻断下一批，暂停不终止 RUNNING，恢复必须重验。
6. 回滚创建新 rollback PackageRelease，记录 source 和 target；旧 RUNNING 不变，旧 PENDING 默认失败关闭，新任务走 rollback Release。
7. 配置回滚不撤销 MES／ERP／QMS 写入；补偿必须独立审批、幂等并取得 businessReceipt。

## 4. 实际证据与验证

### 4.1 只读调查证据

- [REQ-RBR](../../../docs/requirements/REQ-RBR-role-build-release.md)
- [governance/src/v1.ts](../../../governance/src/v1.ts)
- [governance/src/compiler.ts](../../../governance/src/compiler.ts)
- [governance/src/asset-production.ts](../../../governance/src/asset-production.ts)
- [governance/src/release-signing.ts](../../../governance/src/release-signing.ts)
- [governance/src/fleet-v1.ts](../../../governance/src/fleet-v1.ts)
- [node-agent/node-agent.mjs](../../../node-agent/node-agent.mjs)
- [governance/db/migration-v31.sql](../../../governance/db/migration-v31.sql)
- [governance/db/migration-v31-detailed.sql](../../../governance/db/migration-v31-detailed.sql)
- [governance/db/migration-v31-detailed2.sql](../../../governance/db/migration-v31-detailed2.sql)
- [governance/test/compiler.test.mjs](../../../governance/test/compiler.test.mjs)
- [governance/test/release-signing.test.mjs](../../../governance/test/release-signing.test.mjs)
- [node-agent/test/artifact-contract.test.mjs](../../../node-agent/test/artifact-contract.test.mjs)
- [governance/scripts/chain-smoke.mjs](../../../governance/scripts/chain-smoke.mjs)
- [governance/scripts/asset-production-formal.mjs](../../../governance/scripts/asset-production-formal.mjs)
- [console/scripts/validate-role-package-studio.mjs](../../../console/scripts/validate-role-package-studio.mjs)

详细行号、观察和其他路径见[current-state-matrix.md](./current-state-matrix.md)。这些读取属于静态调查，不是测试通过证据。

### 4.2 初次提交时静态交付检查（历史记录）

以下数字只记录本报告初次成稿时（返工前）的快照，不代表 Manager 反馈返工后的当前验证结果；当前结果以本报告 §9 的最新补充和 [design-optimization-report.md](./design-optimization-report.md) 为准。

| 检查 | 结果 | 说明 |
|---|---|---|
| `git diff --check` | 通过（退出码 0） | 只有预存文件的 LF→CRLF 提示；只检查格式／空白问题，不是代码测试 |
| 八份 Markdown 相对链接 | 通过（历史快照） | 初次成稿时检查 130 个相对链接，缺失目标 0；不代表返工后当前数量 |
| 本任务目录文件清单 | 通过 | 规定的八份交付文档齐全，额外交付文件 0；保留原有 task-order／architect-assignment |
| 新增文档尾随空白 | 通过 | 八份文档尾随空白 0，补充覆盖未跟踪文档的静态检查 |
| 生产代码／Migration／共享 ADR 修改 | 未修改 | 本任务设计返工未触及这些区域；允许修改的场景脚本与生成证据见当前报告 §9 |
| commit／push／合并 | 未执行 | 未获授权 |
| 真实发布／生产操作 | `NOT RUN` | 明确非任务范围 |

### 4.3 明确未执行

- `npm test`、`npm run test:core`、`npm run test:ui`：`NOT RUN`。
- 单元测试、集成测试、签名测试、浏览器脚本和 smoke／formal 脚本：`NOT RUN`。
- Migration 空库／旧库升级、回退和故障演练：`NOT RUN`。
- 真实 DSH、真实模型、多节点灰度、激活失败旧版恢复和完整回滚：`NOT RUN`。
- 企业 CA、企业微信、生产节点、长期 soak、真实故障和真实外部补偿：`NOT RUN`。

## 5. 未覆盖项与风险

### 5.1 未覆盖项

1. 目标 API／Schema／事件只是 proposed 契约，尚无实现和兼容性证据。
2. AST 的权威传递闭包、知识快照和 dependencyDigest 尚未由本任务验证。
3. SEC 的 PDP、职责分离、审批撤权／过期和密钥轮换接口尚未联合验收。
4. EVA 的版本化 Dataset／Gate、业务质量、安全硬门禁和在线样本不足尚未实测。
5. Fleet／Runtime 的能力、依赖、容量、心跳新鲜度、激活失败旧版恢复和多节点条件尚未收口。
6. 性能数值均只是建议目标，未做容量评审，不声称达标。
7. Task Order 中 Developer、QA、Manager、Human 分层评审尚未完成；本报告不是 QA Review Report。

### 5.2 风险

- 共享 `v1.ts`／`asset-production.ts`／`approvals.ts`／`fleet-v1.ts` 的并行修改可能造成契约冲突；必须由 Manager 串行。
- 将技术评估写成业务质量、将单节点写成多节点、将 Desired 写成 ready，都会造成证据越级。
- 原地修改已批准 Release 或复用旧审批会破坏签名与审计。
- 破坏性 Migration、旧节点误读新状态、对象存储与 DB 部分成功可能阻塞回退。
- 回滚误改旧 RUNNING、隐式改派旧 PENDING 或自动重放外部写入会扩大业务影响。

## 6. 跨域依赖与 Human 决策

### 6.1 跨域依赖

- **EAAGP-001／AST**：精确 AssetVersion、不可变 digest、传递闭包、deprecated／tenant／ACL、知识 snapshotId、dependencyDigest 和兼容结果。
- **EAAGP-003／SEC**：服务端 principal、对象级 PDP、职责分离、审批轮次／撤权／过期、authzDecisionId、审计和签名轮换。
- **EVA**：版本化 Dataset／Gate、真实 EvaluationRun、完整绑定、质量／安全结论、在线窗口和 insufficient_evidence。
- **Fleet／Runtime**：Assignment 原子 Desired、服务端 ready、能力／依赖／容量／新鲜度、完整 Artifact 校验、旧版恢复和真实多节点。

本任务未等待、读取或写入 EAAGP-001／003 的交付物，也未修改其文件；上述内容是后续联合契约需求，不是对方已完成声明。

### 6.2 Human 待决策

1. 紧急回滚是否允许简化审批及范围、时限和补审。
2. 双人审批和职责分离规则。
3. 灰度阈值、最小样本量、观察窗和失败容忍。
4. 旧 PENDING 回滚后是否维持失败关闭。
5. 证据保留、生产灰度范围、E3 准入和长期运行要求。
6. additive Migration 的旧 API 弃用窗口和最终收缩时机。
7. 签名密钥轮换、撤销和企业责任方。

## 7. 回滚方式

本任务只新增设计文档。若草案被驳回：

1. 保留评审意见和现状证据，撤回未批准的 ADR／契约草案，不修改共享 `docs/adr` 冒充新决策。
2. 删除或替换本任务目录内相应草案需由 Manager 按任务流程决定；不得借机改动生产代码、需求、Task Order 或其他任务文件。
3. 后续实现回滚按[实施切片](./implementation-slices.md)和[验收计划](./acceptance-plan.md)：先停止新写／新发布，保留不可变对象与审计，切回兼容读路径；不自动 DROP 数据，不原地复活 Release，不自动重放业务写入。

## 8. 下一步评审门禁

1. Manager 复审本轮更正后的设计包并审核跨域假设和共享文件顺序；正式 ADR 编号仍待分配。
2. Full-stack Developer B 做可实施性评审，AST／SEC／EVA／Fleet／Runtime 做契约评审。
3. QA 独立反查 REQ 8/8、AC-06～16、状态覆盖和证据级别；不得由本报告代替。
4. Human 完成关键决策并批准实施 Task Order 后，才进入 S0。

## 9. Human 反馈后的基线界面细化补充（2026-11-06）

Human 指出原静态界面稿没有贴合已经运行的 `localhost:7100` 基线。针对该反馈，在不触发任何页面写操作的前提下，只读检查了 RoleDefinition、岗位包工作台、BuildArtifact、PackageRelease、发布审批和统一部署中心，并核对对应 Console 组件。

- 旧 `ui-preview.png` 属于概念卡片，不能直接指导现有模块的子功能实现；现已按真实导航、页面标题、Metrics 卡、列表/详情分栏、五阶段工作台和血缘栏重绘为 UI-01～08 八屏细节稿。
- [ui-preview.md](./ui-preview.md) 将每页拆成“现有基线功能、增量交互、字段/API、阻断和验收”，明确现有 API 与待接入能力；[acceptance-plan.md](./acceptance-plan.md) 新增 UI-01～08 逐屏 E1 验收映射；[implementation-slices.md](./implementation-slices.md) 将子功能落到现有 Console 组件与串行实施顺序。
- 指标中的少数数量来自只读页面快照；示例记录、状态、digest、批次和门禁为设计夹具。预览不是 localhost 截图或实现证明，未对浏览器执行创建/审批/部署/暂停/回滚。
- 最新主交付与评审结论见 [design-optimization-report.md](./design-optimization-report.md)。Manager 前三轮发现的本域字段冲突已修正；第四轮新增的 SEC subject 字段、AST 目标契约标注、scope digest 命名问题已按报告 §9.3 修正；第四轮提出的 SEC 消费中间态和样本等待派生状态也已落实。第五轮 Manager 设计复核待进行，任务仍为 `REVIEW`。Manager 集成验收尚未完成；QA、Human 接受、生产源码/API/DB/浏览器 E1 验收仍为 `NOT RUN`。
- 本轮代码基线 HEAD 为 `22e466e36ae3949427eefa0912fcc52f4c788905`，要求基线 `22c4d79509de3bc2268f8c74bb01fdda362d24a5` 是其祖先；工作树存在授权范围外的其他变更，本任务未修改这些文件。EAAGP-002 设计和场景文件未跟踪、未 stage、未 commit。
- 当前最新命令：`2026-11-06T17:14:40+08:00`，Schema 4/4、RBR 场景 13/13 PASS；EAAGP-002 相对链接 173 条、0 断链；`git diff --check` 退出码 0（本任务文件未跟踪，另做文本/JSON 检查）。证据级别仅 `DESIGN-E0`；其余阶段 `NOT RUN`。
- Task Order §1 的 `9/9` 是启动包记录的初始核心场景结果；按用户边界保持 Task Order 原文不变，不将它当作当前验证数字。当前本领域 runner 结果为 13/13 DESIGN-E0 PASS。
