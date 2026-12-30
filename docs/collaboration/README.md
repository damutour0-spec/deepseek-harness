# EAAGP 协作规范索引

1. [协作开发规范](./01-COLLABORATION-STANDARD.md)：组织、决策权、工作流、状态和治理节奏。
2. [Agent 角色定义](./02-AGENT-ROLE-DEFINITION.md)：Human、Manager、Product Designer、Full-stack Developer、QA 和按需角色。
3. [Task Order 与需求拆分](./03-TASK-ORDER-STANDARD.md)：Requirement ID、任务粒度、审批、验收和变更。
4. [交付与验收](./04-DELIVERY-AND-ACCEPTANCE.md)：DoD、A1–A4 验收、E0–E3 证据、缺陷和报告。
5. [跨平台执行](./05-CROSS-PLATFORM-EXECUTION.md)：统一 Git、Worktree、并行边界和唯一集成。
6. [架构与方案设计协作规范](./06-DESIGN-COLLABORATION.md)：EAAGP-HAS V1.2；Product Designer 角色、设计分级、六阶段设计流程、Human 决策、Decision Log 和 Definition of Design Done。
7. [可扩展多 Bot 运行与人机协同契约](./07-MULTI-BOT-OPERATIONS.md)：EAAGP-HAS 2.1；五平面可扩展 `1+1+N+M+K` 拓扑（起步 `1+1+3+1+0`）、O(1) 双出口收敛、L0/L1/L2 自治、09:30/20:30 合批与 ≤3 队列上限、单 Task Order D1/D2-D3 三段接力、防停摆/互斥锁/15 行 Resume Card、两层表达与静默默认、总览板数据契约及 Phase A/B/C 分步落地。

注册表：

- [Bot 注册表与准入名录（BOT-REGISTRY）](./BOT-REGISTRY.md)：`1+1+3+1+0` 起步常驻舰队名录（含 `PLANNED_POST_CONTRACT` 过渡状态）、`ARCHIVED / REUSABLE` 归档位、未来 `N=4+ / M=2+ / K≥1` 扩展槽位模板、6 项标准准入字段与变更/注销流程。

角色提示词：

- [Product Designer Agent](./prompts/PRODUCT-DESIGNER-AGENT.md)：业务方案与 UI/UX 主责、产品信息架构、高保真原型、状态覆盖和与 Architect 的联合校验。
- [Architect Agent](./prompts/ARCHITECT-AGENT.md)：架构与契约设计职责、强制约束、设计包模板、Manager 分工卡和启动指令。
- [Full-stack Developer：数字资产中心](./prompts/FULLSTACK-ASSET-CENTER.md)：资产版本、Schema／本体、Variant、依赖和完整交付约束。
- [Full-stack Developer：岗位和发布中心](./prompts/FULLSTACK-ROLE-RELEASE.md)：岗位包、确定性构建、评估审批、签名发布和回滚。
- [Full-stack Developer：权限与审计](./prompts/FULLSTACK-SECURITY-AUDIT.md)：身份、对象授权、PDP／PEP、动作审批、租约和审计。
- [Full-stack Developer：Enterprise Agent Marketplace](./prompts/FULLSTACK-ENTERPRISE-AGENT-MARKETPLACE.md)：上架、目录、受控获取和安装申请。

配套入口：需求基线 `docs/requirements/`，任务目录 `.tasks/`，Agent 执行约定 `AGENTS.md`，贡献流程 `CONTRIBUTING.md`。
