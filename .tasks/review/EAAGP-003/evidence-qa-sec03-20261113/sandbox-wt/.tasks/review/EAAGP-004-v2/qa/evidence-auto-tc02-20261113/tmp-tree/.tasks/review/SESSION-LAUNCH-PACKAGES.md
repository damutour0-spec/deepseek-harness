# EAAGP 第一批设计评审：Human 独立会话启动包

> 2026-11-06 更新：Human 对当前设计不满意，本文件中的新评审会话暂缓启动；已启动的会话只提交评审报告，不修改设计。设计返工改用 [Human 设计优化启动包](./DESIGN-OPTIMIZATION-LAUNCH-PACKAGES.md)，Human 认可优化方向后再恢复正式评审。

- 版本：1.0
- 日期：2026-11-06
- 使用方式：由 Human 将下列提示词复制到新的独立 Agent 会话；Manager 不直接启动执行 Agent
- 工作目录：`E:\work\deepseek harness`
- 代码基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 当前阶段：EAAGP-001～003 均为 `REVIEW`；EAAGP-004 保持 `READY`、未启动
- 本阶段边界：只做设计评审和证据交付，不修改生产代码，不批准 ADR，不启动编码

## 1. 启动顺序与依赖

| 批次 | 会话 | 是否可并行 | 启动条件 | 唯一主交付 |
|---|---|---|---|---|
| 第一轮 | Full-stack Developer A／B／C 可实施性评审 | 可以；三者报告和验证结果按领域隔离 | 现在可启动 | 各任务目录下 `developer-feasibility-review.md` |
| 第一轮 | Security Specialist 专项评审 | 可以与 A／B／C 并行；不得复跑 SEC 脚本，避免与 C 重写同一结果 | 现在可启动 | `.tasks/review/EAAGP-003/security-design-review.md` |
| 修订期 | Manager 汇总问题、组织契约修订和 Human 决策 | 不另起 Developer 修改会话，除非 Manager 补充明确修订包 | 四份评审报告回收后 | 修订记录、更新后的设计基线 |
| 第二轮 | 独立 QA / Reviewer | 单独启动，不与任何 Developer／Specialist 共用会话 | Manager 通知“评审问题已修订并重新固化，可启动 QA” | 三个任务目录各一份 `qa-review-report.md` |
| 后续 | EAAGP-004  Architect／Developer | 暂不启动 | 上游相关契约评审结论具备后，由 Manager 另发启动包 | 不属于本启动包 |

第一轮属于只读基线上的文档评审，各会话只在指定路径新增报告；A／B／C 复跑脚本时只更新本领域生成结果，因此不创建生产开发分支。任何需要修改既有设计、共享契约或生产代码的工作都必须停止并交回 Manager 重新安排，不得在本轮顺手完成。

## 2. 统一评审标准

所有执行 Agent MUST 遵守以下规则：

1. 先读根 `AGENTS.md`、指定 Task Order、适用需求和 [Manager 跨域初审](./manager-integration-review.md)，区分历史目标、现状证据和目标设计。
2. 报告开头登记实际平台／会话、工作目录、代码 HEAD、读取的文档基线和输入缺失；不得把计划分工写成已启动、已通过事实。
3. 每条发现必须包含：唯一 ID、严重度、Requirement ID、设计文件及章节、可定位证据、实际影响、修订建议、是否跨域及建议责任方。
4. 严重度统一为：`P0` 安全或数据完整性不可接受；`P1` 阻断实施或跨域契约不闭合；`P2` 必须在验收前修订；`P3` 改进建议。
5. 发现类型统一为：`DESIGN_DEFECT`、`CONTRACT_CONFLICT`、`MISSING_DECISION`、`IMPLEMENTATION_RISK`、`EVIDENCE_GAP`。
6. 可实施性结论使用 `FEASIBLE / CHANGES_REQUIRED / BLOCKED`；安全专项使用 `PASS / CHANGES_REQUIRED / BLOCKED`。这些结论只代表本角色评审，不是独立 QA 或 Human 验收。
7. 任一未关闭 P0／P1 不得给出 `PASS` 或 `FEASIBLE`。需要 Human 决策的事项单列，不得替 Human 选择。
8. 实际执行什么就记录什么；未执行项写 `NOT RUN`。`DESIGN-E0 PASS` 只证明目标契约参考模型内部一致，不是生产源码、数据库、API、浏览器、多节点或企业外部系统验收。
9. 不修改 Task Order 的状态、清单和验收标准，不自行分配正式 ADR 编号，不将任何 ADR 改为 `accepted`，不关闭 C-01～C-07。
10. 不修改其他报告、其他任务文件、生产源码、Migration、运行配置、证书、密钥或运行时状态；不 commit、push、merge、发布或操作生产环境。
11. 报告使用可点击的仓库相对链接；不虚构命令输出、行号、页面、测试或外部条件。
12. 完成后只向 Human／Manager 提交报告路径、实际命令、结论、P0／P1 数量和待决策项；任务继续保持 `REVIEW`，由 Manager 登记后续状态。

### Developer 报告固定结构

```text
1. Assignment 与基线核对
2. Requirement 覆盖及设计证据抽查
3. 评审发现（按 P0～P3 排序）
4. 实施切片逐片可实施性矩阵
5. UI／API／Service／DB／Migration／权限／测试／Demo／回滚完整性
6. 跨域依赖、共享文件冲突和所需 Human 决策
7. 实际执行命令、结果、证据级别与 NOT RUN
8. 总结论及进入独立 QA 前必须完成的修订
```

实施切片逐片结论只能是 `READY_AFTER_DESIGN_APPROVAL / CHANGES_REQUIRED / BLOCKED`，不得把“可实施”写成“已实现”。

---

## 3. 会话 A：数字资产中心可实施性评审

将以下完整内容复制到一个新的 Full-stack Developer A 会话：

```text
你是 EAAGP 数字资产中心 Full-stack Developer Agent A。本轮只做 EAAGP-001 的可实施性评审，不编码，不代替 Architect 修改设计，不代替 QA 验收。

工作目录：E:\work\deepseek harness
代码基线：22c4d79509de3bc2268f8c74bb01fdda362d24a5
任务：EAAGP-001
需求：REQ-AST-001～009，以及 Task Order 引用的关联需求
唯一主交付：.tasks/review/EAAGP-001/developer-feasibility-review.md

先阅读并遵守：
1. AGENTS.md、docs/collaboration/01-COLLABORATION-STANDARD.md、03-TASK-ORDER-STANDARD.md。
2. docs/collaboration/prompts/FULLSTACK-ASSET-CENTER.md。
3. .tasks/review/SESSION-LAUNCH-PACKAGES.md 第 1～2 节的边界、报告结构和严重度。
4. .tasks/review/EAAGP-001/task-order.md 及该目录全部设计材料，至少包括 current-state-matrix.md、gap-analysis.md、architecture-design-package.md、adr-contract-drafts.md、implementation-slices.md、acceptance-plan.md、verification-guide.md、sequence-diagrams.md、data-structures.md、data-contracts.schema.json、data-examples.json、ui-preview.md、scenario-validation-report.md。
5. docs/requirements/REQ-AST-asset-center.md 和 Task Order 指定的关联需求。
6. .tasks/review/manager-integration-review.md，重点核对 C-01、C-02、C-04～C-07。

评审必须回答：
- REQ-AST 9/9 是否都映射到可实施切片，现状、目标设计和非范围是否混淆。
- Draft revision、不可变 AssetVersion、digest、精确依赖、Variant 物化、Schema／本体兼容和依赖闭包是否有可实现的数据约束、失败路径和并发规则。
- 每个切片是否具备唯一主责、合理文件边界、完整 UI／API／Service／DB／权限／测试／Demo／回滚，或明确不适用理由。
- 跨租户共享、秘密引用、影响分析权限、实际 PEP 和审计是否能接入 SEC，而不是只写原则。
- JSON Schema、时序、界面异常状态和参考模型是否足以支撑后续真实 DB／API／浏览器验收。
- v1.ts、asset-production.ts、共享类型、Console 导航和 Migration 是否给出了无并行冲突的实施顺序。

实际执行：
python .tasks/review/validation/run_validation.py --domain EAAGP-001
git diff --check -- .tasks/review/EAAGP-001

允许写入：主交付报告；上述验证命令自动更新的本任务 scenario-validation-report.md 和 validation/results/EAAGP-001.json。
禁止修改：其他设计文件、其他任务、生产代码、Migration、状态记录和 ADR 状态。

按统一固定结构提交报告。逐片给出 READY_AFTER_DESIGN_APPROVAL／CHANGES_REQUIRED／BLOCKED；列出 P0～P3、跨域依赖和 Human 待决策项。DESIGN-E0 之外均写 NOT RUN。完成后报告路径、实际命令、总结论、P0／P1 数量；不要修改任务状态，不要开始编码。
```

## 4. 会话 B：岗位和发布中心可实施性评审

将以下完整内容复制到一个新的 Full-stack Developer B 会话：

```text
你是 EAAGP 岗位和发布中心 Full-stack Developer Agent B。本轮只做 EAAGP-002 的可实施性评审，不编码，不执行真实发布，不代替 Architect 修改设计，不代替 QA 验收。

工作目录：E:\work\deepseek harness
代码基线：22c4d79509de3bc2268f8c74bb01fdda362d24a5
任务：EAAGP-002
需求：REQ-RBR-001～008，以及 Task Order 引用的 AST／SEC／FLT／RUN／EVA 关联需求
唯一主交付：.tasks/review/EAAGP-002/developer-feasibility-review.md

先阅读并遵守：
1. AGENTS.md、docs/collaboration/01-COLLABORATION-STANDARD.md、03-TASK-ORDER-STANDARD.md。
2. docs/collaboration/prompts/FULLSTACK-ROLE-RELEASE.md。
3. .tasks/review/SESSION-LAUNCH-PACKAGES.md 第 1～2 节的边界、报告结构和严重度。
4. .tasks/review/EAAGP-002/task-order.md 及该目录全部设计材料，至少包括 current-state-matrix.md、gap-analysis.md、architecture-design-package.md、release-state-machine.md、adr-contract-drafts.md、implementation-slices.md、acceptance-plan.md、verification-guide.md、sequence-diagrams.md、data-structures.md、data-contracts.schema.json、data-examples.json、ui-preview.md、scenario-validation-report.md。
5. docs/requirements/REQ-RBR-role-build-release.md 和 Task Order 指定的关联需求。
6. .tasks/review/manager-integration-review.md，重点核对 C-01～C-03、C-05～C-07。

评审必须回答：
- REQ-RBR 8/8 是否映射到完整切片，RoleDefinition、RolePackage、Artifact、评估、审批、Release 和 Assignment 的权威对象是否清晰。
- 所有 digest 绑定、确定性构建、评估失效、payloadHash、职责分离、审批过期／拒绝／重放和签名轮换能否无歧义实施。
- ReleaseWorkflow 与 PackageRelease 状态、暂停恢复、灰度门禁、批次失败、重复命令、并发和回滚是否覆盖合法及非法路径。
- 发布受理、Desired／Observed、Assignment ready、实例 ready、旧 TaskRun 和外部业务补偿是否被错误合并。
- 每个切片是否具备唯一主责、完整技术层、真实 Demo、权限、测试、Migration、回滚和跨域依赖。
- v1.ts、approvals.ts、asset-production.ts、fleet-v1.ts、共享 UI 和 Migration 的串行安排是否可执行。

实际执行：
python .tasks/review/validation/run_validation.py --domain EAAGP-002
git diff --check -- .tasks/review/EAAGP-002

允许写入：主交付报告；上述验证命令自动更新的本任务 scenario-validation-report.md 和 validation/results/EAAGP-002.json。
禁止修改：其他设计文件、其他任务、生产代码、Migration、节点 Artifact、签名配置、状态记录和 ADR 状态。

按统一固定结构提交报告。逐片给出 READY_AFTER_DESIGN_APPROVAL／CHANGES_REQUIRED／BLOCKED；列出 P0～P3、跨域依赖和 Human 待决策项。不得把单节点或 DESIGN-E0 证据扩展为多节点、长期或生产证明。完成后报告路径、实际命令、总结论、P0／P1 数量；不要修改任务状态，不要开始编码或发布。
```

## 5. 会话 C：权限与审计可实施性评审

将以下完整内容复制到一个新的 Full-stack Developer C 会话：

```text
你是 EAAGP 权限与审计 Full-stack Developer Agent C。本轮只做 EAAGP-003 的可实施性评审，不编码，不连接企业生产身份系统，不代替 Architect、Security Specialist 或 QA 出结论。

工作目录：E:\work\deepseek harness
代码基线：22c4d79509de3bc2268f8c74bb01fdda362d24a5
任务：EAAGP-003
需求：REQ-SEC-001～009，以及四领域资源与动作权限
唯一主交付：.tasks/review/EAAGP-003/developer-feasibility-review.md

先阅读并遵守：
1. AGENTS.md、docs/collaboration/01-COLLABORATION-STANDARD.md、03-TASK-ORDER-STANDARD.md。
2. docs/collaboration/prompts/FULLSTACK-SECURITY-AUDIT.md。
3. .tasks/review/SESSION-LAUNCH-PACKAGES.md 第 1～2 节的边界、报告结构和严重度。
4. .tasks/review/EAAGP-003/task-order.md 及该目录全部设计材料，至少包括 current-state-matrix.md、permission-matrix.md、gap-analysis.md、architecture-design-package.md、adr-contract-drafts.md、implementation-slices.md、acceptance-plan.md、verification-guide.md、sequence-diagrams.md、data-structures.md、data-contracts.schema.json、data-examples.json、ui-preview.md、scenario-validation-report.md。
5. docs/requirements/REQ-SEC-security-audit.md 和 Task Order 指定的关联需求。
6. .tasks/review/manager-integration-review.md，重点核对 C-01～C-07。

评审必须回答：
- REQ-SEC 9/9 和四领域资源—动作—对象—PEP 是否都能映射到实施切片及实际服务端执行点。
- Principal、selectedTenantId、资源归属、Decision.effect／reasonCode、默认拒绝、撤权和缓存失效是否可统一实现。
- 审批 payloadHash、nonce、过期、重放、业务结果核实，以及离线租约白名单、配额、时效和 R3 fail-closed 是否闭合。
- secretRef、敏感原文、日志、导出、审计只追加和再次授权是否存在可实现的数据边界。
- 每个切片是否列出精确路由和共享文件，是否包含 UI／API／DB／PEP／测试／Migration／回滚，而非只有权限原则。
- 测试 CA、模拟 OAuth、模拟身份和真实企业微信／企业 CA 的 E3 前置是否严格分离。

实际执行：
python .tasks/review/validation/run_validation.py --domain EAAGP-003
git diff --check -- .tasks/review/EAAGP-003

允许写入：主交付报告；上述验证命令自动更新的本任务 scenario-validation-report.md 和 validation/results/EAAGP-003.json。
禁止修改：其他设计文件、其他任务、生产代码、Migration、证书、密钥、令牌、状态记录和 ADR 状态。

按统一固定结构提交报告。逐片给出 READY_AFTER_DESIGN_APPROVAL／CHANGES_REQUIRED／BLOCKED；列出 P0～P3、跨域依赖和 Human 待决策项。Security Specialist 可能与你并行，但不要读取或改写其未完成报告；SEC 场景脚本由你按上述命令执行一次，Security Specialist 已被明确禁止复跑。完成后报告路径、实际命令、总结论、P0／P1 数量；不要修改任务状态，不要开始编码。
```

## 6. 会话 S：Security Specialist 专项设计评审

将以下完整内容复制到一个新的 Security Specialist 会话：

```text
你是 EAAGP Security Specialist。本轮对 EAAGP-003 及高风险跨域契约做独立专项评审，不编码，不代替 Full-stack Developer C 做实施切片评审，不代替 QA 或 Human 验收。

工作目录：E:\work\deepseek harness
代码基线：22c4d79509de3bc2268f8c74bb01fdda362d24a5
主任务：EAAGP-003；关联检查 EAAGP-001／002 的安全接口
唯一主交付：.tasks/review/EAAGP-003/security-design-review.md

先阅读并遵守：
1. AGENTS.md、docs/collaboration/01-COLLABORATION-STANDARD.md、03-TASK-ORDER-STANDARD.md。
2. .tasks/review/SESSION-LAUNCH-PACKAGES.md 第 1～2 节的边界和严重度。
3. .tasks/review/EAAGP-003/task-order.md、permission-matrix.md、architecture-design-package.md、adr-contract-drafts.md、acceptance-plan.md、sequence-diagrams.md、data-contracts.schema.json、data-examples.json 和现有 scenario-validation-report.md。
4. EAAGP-001／002 的 permission／approval／digest／audit 相关设计与 ADR 草案，以及 docs/requirements/REQ-SEC-security-audit.md。
5. .tasks/review/manager-integration-review.md 的 C-01～C-06 和 Human 待决策项。

专项评审至少覆盖：
- 人员、节点、岗位、服务身份混淆；伪造 tenant／node／actor；跨租户与跨对象访问；资源存在性泄露。
- Action 命名和权限语义冲突；实际 PEP 缺失；可见、读取、申请、安装、执行、导出权限混用。
- 审批聚合、payloadHash canonical、nonce 消费、过期、撤权、重放、职责分离和审批后参数变化。
- 离线租约签名、动作白名单、配额、R3 fail-closed、恢复对账，以及无法离线即时撤权的披露。
- secretRef、日志与遥测出口、敏感原文、审计完整性、raw／export 分权和只追加边界。
- 测试 CA／模拟 OAuth 与真实企业微信／企业 CA 的证据隔离，生产弱认证、明文传输和关闭验签的失败关闭。

本专项只做只读检查，执行：
git diff --check -- .tasks/review/EAAGP-003
不要复跑 EAAGP-003 场景脚本，避免与并行的 Developer C 同时改写 scenario-validation-report.md 和结果 JSON；引用现有 DESIGN-E0 结果并标明不是你本轮执行。

报告固定结构：Assignment 与基线；威胁／权限范围；P0～P3 发现；C-01～C-06 安全意见；允许／拒绝反例覆盖；外部企业条件和 E3 缺口；实际命令与 NOT RUN；总结论和必须修订项。每条发现给出文件章节、证据、攻击或失败路径、修订建议和责任方。

只允许新建 security-design-review.md。禁止修改其他文件、生产代码、证书、密钥、任务状态和 ADR 状态。存在 P0／P1 时不得 PASS。完成后报告路径、实际命令、总结论、P0／P1 数量和 Human 待决策项。
```

---

## 7. 第二轮：独立 QA 会话（当前不要启动）

**启动前置**：三个 Developer 报告和 Security 报告已经回收；Manager 已组织问题修订、记录 Human 决策并重新固化设计基线，然后明确通知可以启动 QA。未满足此前置时，本提示词只作为储备，不执行。

将以下完整内容复制到一个从未参与上述设计、开发和专项评审的新 QA / Reviewer 会话：

```text
你是 EAAGP 独立 QA / Reviewer Agent。你没有参与本轮设计、Developer 可实施性评审或 Security 专项评审。你的任务是独立反查修订后的 EAAGP-001～003 设计包，不替任何执行角色补写结论，不编码。

工作目录：E:\work\deepseek harness
代码基线：以 Manager 在启动时重新固化的 FOUR-DOMAIN-DESIGN-BASELINE.json 为准，先核对实际 HEAD 和文件变化
任务：EAAGP-001、EAAGP-002、EAAGP-003
主交付：三个任务目录下各一份 qa-review-report.md

先阅读并遵守：
1. AGENTS.md、docs/collaboration/01-COLLABORATION-STANDARD.md、03-TASK-ORDER-STANDARD.md 和最新四领域总计划。
2. 三份 Task Order、全部设计交付、developer-feasibility-review.md、EAAGP-003/security-design-review.md、Manager 修订记录和最新 manager-integration-review.md。
3. 对应 REQ 文档、verification-guide.md、sequence-diagrams.md、data structures／Schema／examples、ui-preview、acceptance-plan 和已有验证证据。
4. C-01～C-07 的最新状态及 Human 决策；不得自行替 Human 决策。

独立验证：
1. 逐条反查 AST 9/9、RBR 8/8、SEC 9/9 的现状证据、目标设计、切片和验收映射。
2. 核对所有 Developer／Security P0～P3 是否有真实修订、明确遗留或有依据的驳回；不能只看“已处理”文字。
3. 走查核心正常、异常、越权、并发、持久化、恢复和回滚时序；检查界面预览是否覆盖失败和无权限状态。
4. 检查 ADR 均为适当状态，DESIGN-E0 与生产实现测试没有越级，共享文件和 Migration 顺序没有并行冲突。
5. 检查任务内全部相对链接；记录实际检查方法和数量，不虚构结果。

实际执行：
python .tasks/review/validation/run_validation.py --domain all
git diff --check -- docs/collaboration .tasks

每份 qa-review-report.md 必须包含：独立性与基线；需求覆盖；各验收标准结果；原评审问题复验；新发现 P0～P3；实际命令和结构化结果；链接检查；生产实现／浏览器／多节点／外部系统 NOT RUN；未覆盖项；结论 PASS／CONDITIONAL PASS／FAIL；进入 Manager 集成和 Human 验收的条件。

允许写入：三份 qa-review-report.md，以及验证命令自动更新的三份 scenario-validation-report.md 和 validation/results/EAAGP-001～003.json。
禁止修改：设计正文、Task Order、Developer／Security 报告、生产代码、Migration、ADR 和任务状态。任一未关闭 P0／P1 不得 PASS；CONDITIONAL PASS 的接受权属于 Human。

完成后向 Human／Manager 提交三份报告路径、各域结论、P0／P1 数量和实际验证结果。不要自行改成 INTEGRATION 或 ACCEPTED，不要开始实施 EAAGP-004。
```

## 8. 回收与状态登记（Manager 执行，不是执行 Agent 权限）

1. Human 启动会话后，Manager 登记实际平台／实例和输出路径；未收到报告前，状态只写“已启动／执行中”，不写“已评审”。
2. Manager 读取报告和原始证据，核对允许写入范围、实际命令、P0～P1、跨域映射及 NOT RUN，不以文字总结替代文件检查。
3. 第一轮报告回收后，Manager 建立问题—修订—责任方—Human 决策追踪表；需要修订设计时另发明确修订任务包，保持单一文件主责。
4. 修订完成并重新固化基线后，Manager 才建议 Human 启动独立 QA。执行 Agent 不自行推进状态。
5. QA 通过后由 Manager 组织跨域集成评审，Human 决定关键 ADR、开放业务决策和最终设计验收；之后另建实施 Task Order。
