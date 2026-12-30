# 多 Agent 协作与项目治理

> 本文是治理摘要和规范入口，讨论“使用多个 Agent 开发本项目”，不等同于产品内部的数字员工多 Agent 编排。完整、可执行口径已拆入 `docs/collaboration/`，避免两份规范长期漂移。

## 当前组织模式

**Human 决策，Manager 统筹与唯一集成，Product Designer 主责产品与 UI/UX 设计，Full-stack Developer 端到端交付，QA 独立验收，Architect / Specialist 按需参与。**

| 角色 | 核心责任 |
|---|---|
| Human | 业务目标、范围、重大架构、重要权限和最终业务验收 |
| Manager Agent | 需求拆解、Task Order、分配协调、状态、集成和汇报 |
| Product Designer Agent | 业务方案、业务流程、页面结构、高保真 UI 和可交互原型主责 |
| Full-stack Developer Agent | 对完整业务功能的 UI、API、Service、DB、权限、测试、文档和 Demo 负责 |
| QA / Reviewer Agent | 独立复验需求、质量、安全、测试和证据边界 |
| Architect / Specialist | 按需处理跨模块设计和专项风险，不形成多头业务决策 |

开发任务不再按“前端 Agent / 后端 Agent”永久分工。一个完整业务切片只设一个 Developer 主责；任务过大时按可演示的业务阶段拆分，而不是把联调和最终结果留在技术层之间。在多 Bot 运行态下，上述角色映射到 [07-MULTI-BOT-OPERATIONS.md](./collaboration/07-MULTI-BOT-OPERATIONS.md) 定义的五平面可扩展拓扑（Control / Decision / Execution / Assurance / Design-Specialist），对 Human 常规沟通严格收敛为双出口，在役实例与写域/锁边界统一登记于 [BOT-REGISTRY.md](./collaboration/BOT-REGISTRY.md)。

## 强制执行入口

1. [协作开发规范](./collaboration/01-COLLABORATION-STANDARD.md)：决策权、工作流、生命周期、治理节奏和变更。
2. [角色定义](./collaboration/02-AGENT-ROLE-DEFINITION.md)：Product Designer、Full-stack 责任、Manager 边界和独立 QA。
3. [Task Order 规范](./collaboration/03-TASK-ORDER-STANDARD.md)：需求 ID、拆粒、审批、验收和任务关闭。
4. [交付与验收](./collaboration/04-DELIVERY-AND-ACCEPTANCE.md)：DoD、A1–A4 验收、E0–E3 证据和缺陷等级。
5. [跨平台执行](./collaboration/05-CROSS-PLATFORM-EXECUTION.md)：分支、Worktree、并行规则和唯一集成。
6. [架构与方案设计协作规范](./collaboration/06-DESIGN-COLLABORATION.md)：Product Designer 角色、设计分级、六阶段设计流程、Decision Log 和设计完成标准。
7. [可扩展多 Bot 运行与人机协同契约](./collaboration/07-MULTI-BOT-OPERATIONS.md)：五平面可扩展 `1+1+N+M+K` 拓扑（起步 `1+1+3+1+0`）、O(1) 双出口收敛、L0/L1/L2 风险分级自治、09:30/20:30 合批与 ≤3 待决上限、单 Task Order 三段接力、互斥锁/防停摆/15 行 Resume Card、两层表达、总览板数据契约及 Phase A/B/C 落地节奏。

配套位置：

- Bot 注册表：[BOT-REGISTRY.md](./collaboration/BOT-REGISTRY.md)（在役名录、归档位、未来扩展槽位与 6 项准入流程）。
- 需求基线：`docs/requirements/`。
- 任务与报告：`.tasks/`。
- Agent 执行约定：根 `AGENTS.md`。
- 贡献流程：根 `CONTRIBUTING.md`。

## 不可降低的治理约束

- 正式开发先有经 Human 审批的 Task Order，缺少 Demo、目录边界或验收命令不得进入并行开发。
- 中大型设计（D2／D3）在设计基线冻结并获 Human 确认前，不得进入开发；设计变更按变更流程处理。
- 跨模块 API、数据库、事件、Artifact 和安全边界先更新 ADR／契约，再修改生产者和消费者。
- 最多建议 2–3 个独立工作流并行；同一核心文件、共享测试入口和关键状态机原则上串行。
- `main` 只接受受控集成；commit、push、合并、发布和生产操作均需所有者明确授权。
- 集成前执行根目录 `npm test`，不得通过隐藏测试、删除断言或缩小范围制造通过。
- 开发验收使用 A1–A4，证据使用 E0–E3；固定夹具、模拟 Provider、测试 CA 和短期实机结果不得升级为生产验收。
- 不提交秘密、运行时状态、数据库目录、日志和本机缓存；历史归档保留当时事实。

当前重点不是增加 Agent 数量，而是用统一需求、统一任务订单、统一质量证据和唯一集成责任减少返工与隐式冲突。
