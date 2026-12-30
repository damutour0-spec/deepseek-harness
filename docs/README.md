# 文档索引

> 文档按“当前状态—需求—架构—协作—交付验证—历史归档”组织。目标需求和技术设计不等于已完成能力；当前事实以最新项目归档和实际证据为准。

## 1. 当前状态与计划

- **[项目归档（2026-11-04）](./项目归档-2026-11-04.md)** — 当前真实完成度、验证结果、生产边界与后续优先级。
- [开发计划 v3.1](./开发计划-v3.1.md) — 阶段 0–3 任务分解和接管复核。
- [能力清单](./能力清单.md) — 模块、表、脚本、Bundle、工具链和验证状态总索引。
- [方案冲突与差距清单](./方案冲突与差距清单.md) — 目标与现状差异、补全进展和决策点。

## 2. 需求基线

- **[需求总入口](./requirements/README.md)** — 需求域、ID、状态、文档分工和维护规则。
- [产品目标与范围](./requirements/00-product-scope.md) — 总体闭环、角色、第一阶段范围和试点边界。
- 业务域：资产中心、知识与上下文、岗位构建发布、Fleet 运行时、任务证据、评估运营、安全审计、控制台、可靠性运维、质量异常分析试点和 Enterprise Agent Marketplace（新增草案），均从需求总入口进入。

## 3. 架构与详细设计

> **文档分层与权威**见 [架构文档体系与变更管理](./架构文档体系与变更管理.md)。

- **[架构蓝图 v2.1](./architecture/架构蓝图.md)** — 目标态架构、板块关系、v2.1 集成图、ADR 索引（**已锁定基线**）。
- [技术方案 v1.2](./architecture/技术方案.md) — 落地技术设计与 orca 借鉴。
- **[《企业 Agent 平台详细方案设计 v3.2（增量）》](./architecture/企业Agent平台详细方案设计-v3.2.md)** — v2.1 增量：MKT/自动化与调度/会话资源交付/Tool Gateway/9 张表/双流程/新增 API/P15~P22/T0~T5。
- [《企业 Agent 平台详细方案设计 v3.1》](./architecture/企业Agent平台详细方案设计-v3.1.md) — v3.2 的基础版（模块级数据模型、接口、状态机、Runtime、安全、控制台、NFR、部署）。
- [架构影响分析 v2.1](./architecture/架构影响分析-v2.1.md) — 平台级架构变更影响与板块影响矩阵。
- [系统交互与时序图 v3.1](./系统交互与时序图-v3.1.md) · [渲染版](./系统交互与时序图-v3.1-渲染版.md) — 总交互、发布、节点收敛、TaskRun、恢复、回滚与偏差决策。
- [架构图 Mermaid](./architecture/架构图.md) · [架构图 SVG](./architecture/架构图.svg) — **历史参考，以蓝图 §3.1 为准**。

## 4. 协作与项目治理

- **[协作开发规范](./collaboration/01-COLLABORATION-STANDARD.md)** — Human、Manager、Full-stack Developer、QA 的总体流程、决策权和状态。
- **[四领域详细设计差分任务总安排](../.tasks/approved/FOUR-DOMAIN-DESIGN-PLAN.md)** — 数字资产中心、岗位和发布中心、权限与审计、Enterprise Agent Marketplace 的任务顺序、标准交付包和统一验收门禁；001～003 设计包评审中，004 为 READY。
- [Agent 角色定义](./collaboration/02-AGENT-ROLE-DEFINITION.md) — 全栈交付主责、四个领域实例、独立 QA 和按需专项角色。
- [Architect Agent 提示词与分工](./collaboration/prompts/ARCHITECT-AGENT.md) — 架构设计约束、角色交接、设计包、分工卡和启动指令。
- Full-stack Developer 领域提示词：[数字资产中心](./collaboration/prompts/FULLSTACK-ASSET-CENTER.md)、[岗位和发布中心](./collaboration/prompts/FULLSTACK-ROLE-RELEASE.md)、[权限与审计](./collaboration/prompts/FULLSTACK-SECURITY-AUDIT.md)、[Enterprise Agent Marketplace](./collaboration/prompts/FULLSTACK-ENTERPRISE-AGENT-MARKETPLACE.md)。
- [Task Order 与需求拆分](./collaboration/03-TASK-ORDER-STANDARD.md) — Requirement ID、任务粒度、审批和变更。
- [交付与验收](./collaboration/04-DELIVERY-AND-ACCEPTANCE.md) — DoD、A1–A4 验收、E0–E3 证据和测试门禁。
- [跨平台执行](./collaboration/05-CROSS-PLATFORM-EXECUTION.md) — 多平台、Worktree、并行边界和唯一集成。
- [架构与方案设计协作规范](./collaboration/06-DESIGN-COLLABORATION.md) — Product Designer 角色、D1–D3 分级、六阶段设计流程、Decision Log 与设计基线冻结。
- **[可扩展多 Bot 运行与人机协同契约](./collaboration/07-MULTI-BOT-OPERATIONS.md)** — 五平面可扩展 N-Bot 拓扑、双出口收敛、L0/L1/L2 自治、09:30/20:30 合批与上限 3 项、防停摆/互斥锁/Resume Card、两层表达与总览板数据契约。
- [Bot 注册表与准入名录](./collaboration/BOT-REGISTRY.md) — 当前在役 Bot、历史归档位、未来扩展槽位模板与 6 项准入流程。
- [治理摘要](./多Agent协作与项目治理.md) — 原治理文档的新规范入口。
- 任务目录：根 `.tasks/`；贡献入口：根 `CONTRIBUTING.md`；Agent 执行入口：根 `AGENTS.md`。

## 5. 交付、测试与上线

- [结果投递闸门与 ReviewHold（TC-RUN-03）](./task-run-review-gate.md) — 一期结果投递闸门、复核 API、ReviewHold 释放槽位/租约、按 payloadHash 幂等投递与 D3 终止链的实现说明。
- [一键回归测试与 CI](./测试与CI.md) — 统一测试入口、隔离环境、端口、证据与 CI 边界。
- [部署与验证清单](./部署与验证清单.md) — P0–P2 验证及 HTTPS/企业微信部署。
- [DEMO 功能恢复清单](./DEMO功能恢复清单.md) — 旧页面盘点、真实 API 接回边界与恢复顺序。
- [开发计划](./开发计划.md) — M0–M6 WBS 与执行状态。
- [交付说明](./交付说明.md) — 交付清单与运行验证步骤。
- [平台交付验收报告](./平台交付验收报告.md) — 历史交付清单与验收结果。
- [剩余工作实施指引](./剩余工作实施指引.md) — M4-replay / M5-2 / M6 步骤。
- [项目总结与上线落地规划](./项目总结与上线落地规划.md) — 差距分析与 P0–P3 路线。

## 6. 决策记录（ADR）

- [ADR 0001](./adr/0001-mcp-tool-boundary.md) — MCP 工具边界。
- [ADR 0002](./adr/0002-tool-namespace.md) — 工具命名空间。
- [ADR 0003](./adr/0003-five-layer-asset-model.md) — 五层资产模型与中心编译。
- [ADR 0004](./adr/0004-detailed-design-roadmap.md) — 详细方案 v3.1 落地路线。
- [ADR 0005](./adr/0005-assignment-authority.md) — Assignment 为发布与调度最小权威单元，TaskRun 冻结执行事实。
- [ADR 0006](./adr/0006-session-event-dual-mode.md) — Session/Event 双模式与 UsageGrant/AutomationSubscription（平台 ADR-8）。
- [ADR 0007](./adr/0007-automation-scheduling-module.md) — 自动化与调度板块（平台 ADR-9）。
- [ADR 0008](./adr/0008-dsh-resource-registration.md) — DSH 资源注册与 attestation 门禁（平台 ADR-10）。
- [ADR 0009](./adr/0009-session-resource-delivery.md) — 会话资源交付（平台 ADR-11）。
- [ADR 0010](./adr/0010-tool-gateway-toolgrant.md) — Tool Gateway / ToolGrant / 本地执行（平台 ADR-12）。
- [ADR 0011](./adr/0011-market-install-retirement.md) — market-install 退役与历史迁移（平台 ADR-13）。
- [ADR 0012](./adr/0012-immediate-termination.md) — 立即终止安全点与离线 fail-closed（平台 ADR-14）。

## 7. 历史归档

- [项目归档（2026-11-04）](./项目归档-2026-11-04.md) — 当前最新归档。
- [项目归档（2026-11-03）](./项目归档-2026-11-03.md) — Windows 构建修复、动态上下文真实注入与运行边界。
- [项目归档（2026-11-02）](./项目归档-2026-11-02.md) — 历史 P1、资产生产与正式 ContextSnapshot 验收。
- [项目开发与接管快照（2026-10-30）](./项目归档-2026-10-30.md) — 历史接管快照与早期真实 DSH 验收。

## 约定

- 文档与代码同步：见根 `README.md` 四条铁律。
- 需求只放业务目标、规则和验收追踪；技术方案由架构文档与 ADR 维护，避免双重事实来源。
- ADR 编号规则：`NNNN-小写短横线标题.md`，四位数自增。
- 历史归档保留当时事实，新结果写入最新状态，不回写历史结论。
