# Task Order

## 1. 基本信息

- Task ID：GOV-ORCA-001
- Title：协作契约迁移 Orca 的条款修订（试点任务）
- Status：IN_PROGRESS
- Priority：P1（Orca 管理流程试点）
- Requirement IDs：无（治理文档任务，关联 `docs/collaboration/` 协作契约基线）
- Background：项目协作管理从"DSH 会话中人工担任 Manager + Human 手动启动各 Agent 会话"迁移到 Orca 平台：常驻 Manager agent（Kimi）在 Orca 上统筹，执行 Agent 以 Orca worker 方式在独立 worktree 运行。协作契约需修订"会话启动"相关条款以匹配，其余治理规则不变。本次修订已经 Human 批准范围。本任务同时是 Orca 管理流程的试点：验证 Task Order → worker 执行 → 独立评审 → 集成 的闭环。
- Objective：按已批准的 6 项修订点更新 `docs/collaboration/` 01/02/03/05 四个文件，使其与 Orca 驱动执行 Agent 的协作模式一致；其余治理规则不变。
- Human Approver / Approval Date：Human（修订范围已批准，见 Background）
- Manager / Integration Owner：Kimi（Orca 常驻 Manager，orca_session_id:290fab1c-5063-49e0-8c6f-e7450e72e484）
- Developer / Execution Platform：Full-stack Developer（文档任务），Orca worker（Kimi Code CLI，orca_session_id:0adfa786-4f12-4fcd-888c-05931f96889c）
- Base Commit / Branch / Worktree：基线 `origin/docs/d-h-erp-ssh-rotation-runbook` 顶端（c072940）；分支 `docs/orca-collaboration-adjustment`；Worktree `C:/Users/刘国良/orca/workspaces/deepseek harness/gov-orca-001`。注：原 spec 写"基于 chore/regression-ci-governance"，经 Coordinator 裁决（msg_ba2ac84abaf8）改基线，因该分支不含 `docs/collaboration/` 目录；初版误从本地未推送 commit 9fb4630 切出，经评审指出后已 rebase 至 c072940。

## 2. Demo Scenario

- 用户与前置条件：Human / Manager 打开 PR 与修订后文档。
- 演示步骤：阅读 `docs/collaboration/` 01 §3/§7、02 §2/§3/§10、03 §6、05 §4 的修订段落，对照 6 项修订点逐条核验。
- 预期可见结果：6 项修订全部落地，无范围外改动；"Manager 不直接启动执行 Agent"类旧口径在四个文件中被统一替换。
- 需要证明的权限、持久化或运行事实：纯文档改动，无运行时事实；证据为 git diff 与 PR。
- UI / Demo / 文档参考：`docs/collaboration/` 01/02/03/05。

## 3. Task Checklist

- [x] 完整业务切片：6 项条款修订 + 本 Task Order 建档
- [x] UI（不适用：纯文档任务，无 UI 层）
- [x] API / Service（不适用：纯文档任务，无接口变化）
- [x] DB / Migration（不适用：纯文档任务，无数据层变化）
- [x] 权限 / 安全 / 审计（不适用：无代码与权限变更；READY 门禁审批权表述属文档条款）
- [x] 联调 / 运行时（不适用：纯文档任务）
- [x] 自动化测试：纯文档改动，测试 NOT RUN（见交付报告声明）
- [x] 文档 / Demo：docs/collaboration/ 四文件修订 + 本任务档案

## 4. 技术边界

- 主责目录：`docs/collaboration/`（仅 01/02/03/05 四文件）、`.tasks/in-progress/GOV-ORCA-001/`
- 禁止修改目录：其他任何目录；不得改动任何代码、测试、配置；`06-DESIGN-COLLABORATION.md` 本次不改
- 允许变化的 API / Schema / 事件 / Artifact / 权限：无
- 必须先更新的 ADR / 契约：无（本次修订已经 Human 批准范围）
- Dependencies / 外部条件：Orca 平台 worker 派发机制；`gh` CLI 开 PR
- Environment：Windows + Git Bash；worktree 基于 `docs/d-h-erp-ssh-rotation-runbook`

## 5. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | 修订 1 | 01 §3 工作流中"Human 决定启动顺序、并行度并启动执行 Agent 会话"已改为 Human 审批 Task Order（READY 门禁）+ Manager 启动 Orca worker / 外部平台任务卡由 Human 粘贴启动 | 阅读 01 §3 流程块 | git diff |
| AC-2 | 修订 2 | 01 §3 末段、02 §3 第 5 条、03 §6、05 §4 启动段的"Manager 不直接启动执行 Agent"类表述统一为审批后 Manager 启动 Orca Agent、外部平台 Human 手动启动、READY 门禁在 Human | 阅读四处段落 | git diff |
| AC-3 | 修订 3 | 02 §2 Human 职责改为"决定启动顺序、并行度并批准启动；Orca 通道的执行会话由 Manager 启动" | 阅读 02 §2 | git diff |
| AC-4 | 修订 4 | 03 §6 补充 Orca worker 平台/实例/worktree/分支启动时确定、Manager 直接登记 Assignment；外部平台按现行反馈登记流程 | 阅读 03 §6 | git diff |
| AC-5 | 修订 5 | 01 §7 新增 Orca Items 实时镜像条款，正式档案以仓内 `.tasks/` 与 `docs/` 为准 | 阅读 01 §7 | git diff |
| AC-6 | 修订 6 | 02 新增"角色与默认平台绑定（Orca 执行环境）"小节，含五类角色绑定、QA 交叉验收约束、Codex 评审意见层定位及探针验证注记 | 阅读 02 新增小节 | git diff |
| AC-7 | 边界 | diff 仅触及 4 个协作文档与 `.tasks/in-progress/GOV-ORCA-001/`，无代码/测试/配置改动 | `git diff --stat` | diff 摘要 |
| AC-8 | 交付 | 分支推送、PR 开立（base: docs/d-h-erp-ssh-rotation-runbook）、交付报告归档 | `gh pr view` | PR 链接 |

## 6. Deliverables 与验证命令

- 代码与 Migration：无
- 文档与 ADR：`docs/collaboration/01-COLLABORATION-STANDARD.md`、`02-AGENT-ROLE-DEFINITION.md`、`03-TASK-ORDER-STANDARD.md`、`05-CROSS-PLATFORM-EXECUTION.md`
- Demo 与报告：本 Task Order、`.tasks/in-progress/GOV-ORCA-001/task-completion-report.md`、PR
- 验收命令：

```powershell
git diff --stat docs/d-h-erp-ssh-rotation-runbook...docs/orca-collaboration-adjustment
git diff docs/d-h-erp-ssh-rotation-runbook...docs/orca-collaboration-adjustment -- docs/collaboration/
# 纯文档改动：npm test / test:core / test:ui 均 NOT RUN
```

## 7. 风险、未覆盖项与回滚

- Known Risks：协作条款与 Orca 实际能力的匹配度未经运行验证（02 §10 已注明首次派活前需小任务探针验证）。
- Explicitly Out of Scope：06 号设计协作规范；任何代码、测试、配置；`docs/collaboration/README.md` 与 prompts/；01 §3 流程块中"Human 启动独立 QA 会话"一行（不在批准的 6 项内，已在交付报告未覆盖项中标注，待 Coordinator/Human 决策）。
- Evidence Limits：文档修订的验收为人工阅读 diff，无自动化断言。
- Rollback：revert 分支 `docs/orca-collaboration-adjustment`（或关闭对应 PR 不合并）。

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-12-03 | IN_PROGRESS | Full-stack Developer (Orca worker) | 收到 Task Order；发现基线不含 docs/collaboration/，经 Coordinator 裁决改基线为 docs/d-h-erp-ssh-rotation-runbook | msg_ba2ac84abaf8 |
| 2026-12-03 | REVIEW | Full-stack Developer (Orca worker) | 6 项修订完成并开 PR #2；评审发现分支混入本地未推送 commit 9fb4630，已 rebase 至 origin 基线 c072940（交付 commit 642ebba）并 force-with-lease 推送，PR 仅含一个 commit；CI regression 失败为基线既有问题（签名与基线 run 47030250856 一致），待独立 QA 与集成决策 | PR #2、run 47036359817/47036365090 |

## 附录：Task Order 原文（spec 全文）

> # Task Order GOV-ORCA-001：协作契约迁移 Orca 的条款修订（试点任务）
>
> 你是本任务的 Full-stack Developer（文档任务）。本任务同时是 Orca 管理流程的试点：验证 Task Order → worker 执行 → 独立评审 → 集成 的闭环。
>
> ## 必读
>
> 仓库根目录 README.md、AGENTS.md，以及 docs/collaboration/ 下 01-COLLABORATION-STANDARD.md、02-AGENT-ROLE-DEFINITION.md、03-TASK-ORDER-STANDARD.md、05-CROSS-PLATFORM-EXECUTION.md。06 号设计协作规范本次不改。
>
> ## 背景
>
> 项目协作管理从"DSH 会话中人工担任 Manager + Human 手动启动各 Agent 会话"迁移到 Orca 平台：常驻 Manager agent（Kimi）在 Orca 上统筹，执行 Agent 以 Orca worker 方式在独立 worktree 运行。协作契约需修订"会话启动"相关条款以匹配，其余治理规则不变。本次修订已经 Human 批准范围。
>
> ## 要做的修改（仅限以下 6 项，不得扩大）
>
> 1. `docs/collaboration/01-COLLABORATION-STANDARD.md` §3 标准工作流：将"Human 决定启动顺序、并行度并启动执行 Agent 会话"改为：Human 决定启动顺序与并行度并审批 Task Order（READY 门禁）；审批通过后由 Manager 启动执行 Agent（Orca worker），或对 Orca 不能驱动的平台产出标准任务卡由 Human 粘贴启动。
> 2. 同文件 §3 末段、以及 `02-AGENT-ROLE-DEFINITION.md` §3 第 5 条、`03-TASK-ORDER-STANDARD.md` §6、`05-CROSS-PLATFORM-EXECUTION.md` §4 启动段中的"Manager 不直接启动执行 Agent"类表述：统一修订为"Manager 在 Human 审批 Task Order 后直接启动 Orca 驱动的执行 Agent；外部平台仍由 Human 按启动包手动启动。Task Order 的审批权（READY 门禁）始终在 Human。"保持各文件原有上下文语气，不要整段重写。
> 3. `02-AGENT-ROLE-DEFINITION.md` §2 Human 职责："并启动独立的 Developer、Specialist、QA 等执行会话"改为"决定启动顺序、并行度并批准启动；Orca 通道的执行会话由 Manager 启动"。
> 4. `03-TASK-ORDER-STANDARD.md` §6：补充说明——Orca worker 的执行平台、实例、worktree 与分支在启动时确定，由 Manager 直接登记 Assignment；外部平台通道仍按现行"执行 Agent 反馈、Manager 登记"流程。
> 5. `01-COLLABORATION-STANDARD.md` §7 文档与记录：新增一条"Orca Items 是任务进度的实时镜像，供 Human 查看与决策；正式档案以仓内 .tasks/ 与 docs/ 为准，二者冲突时以仓内为准"。
> 6. `02-AGENT-ROLE-DEFINITION.md` 新增小节"角色与默认平台绑定（Orca 执行环境）"：Manager=Kimi（Orca 常驻）；Product Designer / Architect=DSH 或 Grok；Full-stack Developer=DSH 或 Grok；QA=DSH 或 Grok，但同一任务的 Developer 与 QA 不得为同一平台（交叉验收）；Reviewer / 决策顾问=Codex，其输出为评审意见层，不替代 Human 决策与 Manager 集成。小节末尾注明：角色绑定不代表平台能力已验证，首次派活前需小任务探针验证。
>
> ## 同时完成
>
> - 新建 `.tasks/in-progress/GOV-ORCA-001/task-order.md`，内容为本 Task Order 全文（可复制本 spec），并按 `.tasks/templates/task-order.md` 的字段补齐（若模板存在则遵循其结构）。
>
> ## 边界与门禁
>
> - 只允许修改上述 docs/collaboration/ 文件与新增 .tasks/in-progress/GOV-ORCA-001/task-order.md；不得改动任何代码、测试、配置。
> - 分支：在当前 worktree 的 `docs/orca-collaboration-adjustment` 分支上工作（worktree 已由 Manager 创建，基于 chore/regression-ci-governance）。
> - 已获授权：本任务允许 commit、push 该分支并用 `gh pr create` 开 PR（base: chore/regression-ci-governance）。除此之外不得执行合并、发布或其他写操作。
> - 纯文档改动，测试标记 NOT RUN，不得写 PASS。
>
> ## 交付
>
> 1. 分支推送 + PR 链接；PR 描述列出 6 项修订点、影响文件、证据（diff 摘要）、未覆盖项与回滚方式（revert 该分支）。
> 2. 交付报告写入 `.tasks/in-progress/GOV-ORCA-001/`（按仓内模板），并在最终回复中给出：修改文件清单、每项修改的落点行号、PR 链接、测试 NOT RUN 声明。
> 3. 你拥有这个 PR 直到 ready to merge：关注其 checks 与 review，修复失败或被要求的内容后报告。
>
> 基线变更记录：执行中发现 chore/regression-ci-governance 不含 docs/collaboration/ 目录，经 Coordinator 裁决（2026-12-03，msg_ba2ac84abaf8）改从 docs/d-h-erp-ssh-rotation-runbook 顶端切分支，PR base 相应改为 docs/d-h-erp-ssh-rotation-runbook，其余要求不变。
