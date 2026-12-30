# EAAGP 人机协作开发规范

- 版本：EAAGP-HAS 2.0（仓库落地版）
- 状态：项目协作基线
- 适用范围：EAAGP 项目及其关联开发、审查、测试和集成任务
- 核心模式：Human 决策，五平面多 Bot 协同（Control Plane 指挥统筹与锁仲裁 + Decision Plane 审批合批转译 + Execution Plane 全栈领域交付 + Assurance Plane 独立 QA 总审 + 按需 Design/Specialist；详见 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md) 与 [BOT-REGISTRY.md](./BOT-REGISTRY.md)）

## 1. 目标与原则

本规范解决需求如何进入开发、任务如何分配、完整业务功能如何交付、质量如何独立验证，以及多平台结果如何回归同一 Git 项目的问题。初期使用 Git、分支、Worktree 和受控审批，不将自建 Orchestrator 作为前置条件。

| 原则 | 强制要求 |
|---|---|
| Human 主导 | 业务目标、需求范围、重大架构、重要权限和最终业务验收由 Human 决定 |
| 统筹与审批收敛 | 逻辑 `Manager` 职责在多 Bot 运行态按 `07` 拆分为 **Control Plane**（需求拆解、Task Order、依赖与锁仲裁、状态跟踪与集成协调）与 **Decision Plane**（8 要素转译、L1 合批与 Decision Log），不保留旧单 Manager 过渡口径 |
| 全栈交付 | 每个开发任务以可演示的完整业务能力为边界，不按前端/后端永久分工 |
| 任务订单化 | 正式开发必须先有经审批的 Task Order，再进入开发 |
| Demo 驱动 | 任务必须描述完成后的演示场景和可验证结果 |
| 独立验收 | Developer 的自测不能替代 QA、集成和业务验收 |
| 统一代码管理 | 所有结果通过同一仓库、受控分支和 PR 或等效流程集成 |
| 证据真实 | 不用 Mock、固定夹具、测试 CA 或模拟身份冒充生产验收 |
| 质量优先 | 任何角色不得擅自删除验收项、降低断言或隐瞒未覆盖范围 |

本文中的 **MUST** 表示必须执行，**SHOULD** 表示默认执行且调整时需说明，**MAY** 表示可按任务选择。

## 2. 治理组织与决策权

| 事项 | 提出/执行 | 协调/审查 | 最终决定 |
|---|---|---|---|
| 业务目标、优先级、试点范围 | Human / Manager | 相关领域角色 | Human |
| 需求基线与需求条目 | Manager | Human、Architect、QA | Human 审批目标与范围 |
| Task Order 与 Demo Scenario | Manager | Developer、QA 预审可执行性 | Human |
| 一般任务内技术实现 | Full-stack Developer | Manager | Manager 集成验收 |
| 跨模块 API、数据、事件、Artifact、安全边界 | Architect / Developer | Manager、QA、相关主责角色 | 先 ADR/契约审批，再实施 |
| 重大架构和重要权限变化 | Architect / Manager | QA、Security Specialist | Human |
| 质量结论 | QA / Reviewer | Manager | QA 给出独立结论 |
| 代码集成与发布建议 | Manager | QA、相关主责角色 | Human 授权后执行 |
| 最终业务验收 | Human | Manager 提供证据 | Human |

一个任务 MUST 保持单一主责与唯一集成协调：单域任务仅由 1 个 Execution Plane 执行 Bot 主责；跨域单 Task Order 严格执行**单一主责（单切片唯一执行 Bot + Control Plane 串行仲裁共享文件锁）**（见 `07 §1.2 / §9.2`）。Architect、Specialist 按需参与，不形成长期多头的技术审批链。

## 3. 标准工作流

```text
Human 需求输入
→ Manager 核对现状并澄清（设计阶段一：业务需求理解）
→ Product Designer 产品方案与 UI/UX 设计（设计阶段二）
→ Human 评审页面结构、高保真界面与交互原型
→ Architect 技术架构设计（设计阶段三）
→ Product Designer + Architect 产品与技术联合校验（设计阶段四）
→ Human 确认关键方案 → 设计基线冻结（设计阶段五）
→ 更新 docs/requirements/ 中的需求条目
→ 拆成可独立演示的 Task Order
→ Human 审批范围、Demo 和验收标准
→ Manager 准备标准会话启动包和独立分支/Worktree 方案
→ Human 决定启动顺序与并行度并审批 Task Order（READY 门禁）
→ 审批通过后由 Manager 启动执行 Agent（Orca worker）；Orca 不能驱动的平台产出标准任务卡，由 Human 粘贴启动
→ Manager 登记 Assignment，执行 Agent 核对环境并独立交付
→ 开发、自测、联调、文档和 Demo（设计阶段六）
→ Task Completion Report
→ Assurance Plane（M）独立 QA 复核（强制由剥离编码权的独立复核 Bot 在隔离上下文拉异构 QA worker 执行 A2；**正式废止“执行方自管 QA”与原“Human 手动启动独立 QA 会话”旧口径**，仅非 Orca 外部手工平台保留 Human 手动启动兜底）
→ Manager / Control Plane 集成协调与完整回归（常规合干经 Decision Plane L1 合批，生产/高风险走 L2 强阻断）
→ Human 最终业务验收
→ 归档任务、证据和未覆盖项
```

设计阶段一至六、D1／D2／D3 设计分级、Human 评审点、Decision Log、设计变更和 Definition of Design Done 见 [架构与方案设计协作规范](./06-DESIGN-COLLABORATION.md)。D1 简单任务可按实际复杂度简化；D2／D3 以及涉及核心数据模型、公共接口、权限体系或跨模块依赖时，必须完成分阶段设计与 Human 确认后才能进入 Task Order 与开发。

Control Plane MUST 提供完整、可复制的会话启动包，并在 Human 审批 Task Order 后路由驱动 Orca Execution Plane 与 Assurance Plane Bot 闭环协作（非 Orca 外部手工平台仍由 Human 按启动包手动启动）。Task Order 的审批权（READY 门禁）始终在 Human，启动顺序与实际并行度亦由 Human 决定。执行 Agent 只提交交付和状态建议，不得自行把任务改为 `REVIEW`、`INTEGRATION` 或 `ACCEPTED`，状态由 Control Plane 依据证据登记。早期单 Manager 过渡口径已全面退役，全部角色与在役实例均以 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md) 及 [BOT-REGISTRY.md](./BOT-REGISTRY.md) 为准：指挥/锁仲裁/防停摆归 **Control Plane**，8 要素决策转译/L1 定时合批/Decision Log 归 **Decision Plane**，A2 独立复核归剥离编码权的 **Assurance Plane（`独立QA总审`）**；单任务保持 1 张权威 Task Order，按 D1（`N → M` 异构 QA）或 D2/D3 三段接力（`K` 设计冻结 → `N` 开发 A1 → `M` 独立异构 QA A2）流转，正式废止执行方自管 QA 与 Human 手动启动 Orca QA 旧口径。

需求条目是“为什么做、做什么、如何判定”的基线；Task Order 是“本轮由谁在什么边界内交付”的执行合同。两者 MUST 通过 ID 双向关联，不能用开发计划代替需求验收标准。

## 4. 任务生命周期

```text
BACKLOG → READY → ASSIGNED → IN_PROGRESS → REVIEW → INTEGRATION → ACCEPTED
                    │             │            │
                    └─────────────┴────────────┴──→ REJECTED → IN_PROGRESS
```

异常状态为 `BLOCKED` 和 `CANCELLED`。状态规则：

- `BACKLOG`：需求已记录，Task Order 未完成或未审批。
- `READY`：需求、边界、Demo、验收标准和回滚方式完整，且 Human 已审批。
- `ASSIGNED`：执行平台、Developer 实例、分支/Worktree 和基线提交已明确。
- `IN_PROGRESS`：Developer 正在端到端实施。
- `REVIEW`：Developer 已提交完整交付报告，等待独立 QA。
- `INTEGRATION`：QA 通过后，由 Manager 做跨模块和全量回归。
- `ACCEPTED`：集成通过且 Human 完成最终业务验收。
- `REJECTED`：验收失败，必须记录问题并返回修改，不能直接改标为完成。
- `BLOCKED`：阻塞原因、责任方、所需决策和下一步已记录。

## 5. 治理节奏

- **任务启动**：Manager 核对最新归档、适用需求、ADR、目录边界、基线提交和验收命令。
- **每日异步**：每个执行任务只更新完成项、当前阻塞、下一步和证据链接。
- **契约变化时**：先更新 ADR/契约和需求，再修改生产者、消费者和测试；不等每周会议。
- **每次集成**：Manager 更新开发计划和当前状态，保留历史验收事实。
- **每周复盘**：检查未关闭 ADR、跨模块冲突、返工原因、生产风险和需求变更。
- **每次发布**：记录基线提交、依赖锁、迁移、验证级别、已知边界和回滚方式。

观察指标为一次通过率、返工/回滚原因、跨模块冲突数和未关闭生产风险数；不以 Agent 数量或代码行数衡量效率。

## 6. 需求与范围变更

Developer 发现需求歧义、接口冲突、架构不支持、安全风险或无法满足验收标准时，MUST 停止相关扩展并报告 Manager。变更说明至少包含原要求、问题、原因、架构/周期影响、替代方案和验收影响。

Manager 更新需求及 Task Order，Human 决定是否批准。未经批准，不得用缩小范围、静态页面、Mock 数据或降低测试断言换取“完成”。

## 7. 文档与记录

- 协作规范：`docs/collaboration/`。
- 拆分需求：`docs/requirements/`。
- 架构决策：`docs/adr/`。
- 任务订单与报告：`.tasks/`。
- 当前完成度：最新 `docs/项目归档-*.md`，历史归档不得改写成新事实。
- Orca Items 是任务进度的实时镜像，供 Human 查看与决策；正式档案以仓内 `.tasks/` 与 `docs/` 为准，二者冲突时以仓内为准。

配套规范见本目录第 02–07 文档及 [BOT-REGISTRY.md](./BOT-REGISTRY.md)。若历史文档与本基线冲突，以本目录、根 `AGENTS.md` 和已批准 ADR 为准，并在发现时统一修订，不保留双重口径。
