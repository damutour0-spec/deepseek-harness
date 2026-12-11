# Architect Assignment：EAAGP-001 数字资产中心

## 1. 任务信息

- Task ID：EAAGP-001
- 关联 Task Order：[数字资产中心详细设计差分与实施切片](./task-order.md)
- Requirement IDs：REQ-AST-001～009；关联 REQ-SEC-001～003、REQ-SEC-008、REQ-RBR-001～003、REQ-UI-001～007
- Manager / Integration Owner：Manager Agent
- Architect Instance / Platform：Architect Agent A / Kimi Work coder，设计包已提交
- Priority：高
- Base Commit：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- Documentation Baseline：[基线清单](../../approved/FOUR-DOMAIN-DESIGN-BASELINE.json)
- 角色提示词：[Architect Agent 提示词与分工规范](../../../docs/collaboration/prompts/ARCHITECT-AGENT.md)

## 2. 要解决的架构问题

- 建立 REQ-AST-001～009 的真实现状证据矩阵，区分已实现、部分实现、未实现、未复验和不适用。
- 收口资产目录、不可变版本、精确依赖、Schema／本体、Variant、影响分析和专项 Studio 的对象与契约。
- 明确全局资产租户隔离、对象 PEP、敏感原文、导出和撤权边界。
- 将差距映射为 Full-stack 端到端实施切片，协调 `v1.ts`、共享类型、导航和 Migration 的串行顺序。

## 3. 范围与边界

- 必须调查：`governance/src/` 资产相关模块、`console/src/` 资产组件、`ontology/`、`mcp-connectors/`、`governance/db/`、相关测试与最新归档。
- 只读：生产代码、数据库 Migration、运行配置、节点产物和其他领域任务文件。
- 允许编写：本任务目录下的设计、矩阵和报告；经批准的 `docs/adr/` 与契约草案。
- 明确非范围：生产编码、Migration 实施、知识运行链重构、Release 状态机实现和生产验收。
- 参考实现：不允许。

## 4. 已有约束

- AssetDraft 使用 revision；AssetVersion 和已冻结内容不可变，生产引用固定精确 versionId。
- Variant 固定父版本和白名单 overlay，物化生成新 AssetVersion，不直接部署未治理变体。
- Schema／本体变化必须可定位兼容性和下游影响；秘密只使用 secretRef。
- 跨模块 API、数据、事件、Artifact 和权限变化先形成默认 `proposed` 的 ADR／契约，不自行标记 accepted。
- EAAGP-003 提供权限矩阵，EAAGP-002 提供岗位消费契约；冲突提交 Manager 联合评审。

## 5. 协作接口

- Full-stack Developer 可实施性评审：Full-stack Developer A。
- QA / Reviewer：待分配，必须独立给出结论。
- Specialist：按需引入安全、数据库或本体专项评审。
- 依赖任务：EAAGP-002、EAAGP-003；共享文件与 ADR 编号由 Manager 收口。
- 需要 Human 决策：跨租户共享、重大权限变化、核心数据模型变化和关键 ADR。

## 6. 交付物与验收

- `current-state-matrix.md`：REQ-AST 9/9，含代码／测试路径、E0–E3、差距和未复验项。
- `gap-analysis.md`、`architecture-design-package.md`。
- `implementation-slices.md`、`acceptance-plan.md`、必要 ADR／契约。
- 交付报告和独立 QA 报告；实际未执行的代码测试写 `NOT RUN`。
- 验收覆盖正常、异常、越权、并发、持久化、Migration 兼容和回滚；链接检查及 `git diff --check` 必须通过。

## 7. 审批与状态

- 当前状态：REVIEW。
- Human 审批：2026-11-06，项目所有者第一次回复“可以”批准 Task Order，第二次回复“可以”确认启动第一批；不代表目标设计或 ADR 已批准。
- Manager 登记：Architect Agent A / Kimi Work coder；分支 `docs/EAAGP-001-asset-gap-design`；Worktree `.tmp/worktrees/EAAGP-001`。
- 交付结果：七份设计交付物已提交并由 Manager 回收；待 Full-stack Developer A、独立 QA 和 Human 后续评审，不得视为 ACCEPTED。
