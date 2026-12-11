# Architect Assignment：EAAGP-004 Enterprise Agent Marketplace

## 1. 任务信息

- Task ID：EAAGP-004
- 关联 Task Order：[Enterprise Agent Marketplace 详细设计与差分实施路线](./task-order.md)
- Requirement IDs：REQ-MKT-001～010；关联 REQ-AST-001～004、REQ-RBR-001～008、REQ-SEC-001～004、REQ-SEC-008、REQ-FLT-003～006、REQ-UI-001～007
- Manager / Integration Owner：Manager Agent
- Architect Instance / Platform：Architect Agent D / 执行平台待登记，实例未启动
- Priority：中（第二批，依赖 EAAGP-001～003 契约输出）
- Base Commit：`37e31c4f9e3adad7e056092a8fcace26cac3e10b`（2026-11-09 下发时 HEAD；启动时核对实际 HEAD 和文档漂移）
- Documentation Baseline：[基线清单](../FOUR-DOMAIN-DESIGN-BASELINE.json)
- 角色提示词：[Architect Agent 提示词与分工规范](../../../docs/collaboration/prompts/ARCHITECT-AGENT.md)

## 2. 要解决的架构问题

- 按“零到一详细设计＋现有治理能力复用差分”建立 REQ-MKT-001～010 的 10/10 矩阵。
- 决定上架来源、Listing／Revision、获取／安装申请、升级和下架的权威对象与生命周期。
- 复用 AST／RBR／SEC／Release／Assignment，不复制第二套资产、Artifact、Release 或 Secret 存储。
- 分离可见、申请、安装和执行权限，区分申请受理、审批、部署中与 Assignment 实际 ready。

## 3. 范围与边界

- 必须调查：MKT 需求、AST／RBR／SEC／Fleet／RUN／UI 契约、控制台和数据库现状，以及 EAAGP-001～003 输出。
- 只读：生产代码、Migration、资产／岗位／Release／Assignment 权威数据、节点状态和其他任务文件。
- 允许编写：本任务设计文件及经批准的 Marketplace ADR／契约草案。
- 明确非范围：公开互联网市场、计费分账、任意代码上传执行、真实生产安装和静默自动升级。
- 参考实现：不允许。

## 4. 已有约束

- 上架来源绑定可治理 RoleDefinition／RolePackage 和精确版本；权威对象与状态由批准的 ADR 决定。
- 新版本需要新的评估、审批和获取／升级决策，不得以 latest 静默替换已获取版本。
- 获取申请绑定申请人、租户、版本、目标环境、数据范围和 payloadHash；参数变化使旧审批失效。
- 获批安装调用现有 PackageRelease、RuntimeAssignment 和部署流程，不直接修改节点产物。
- 上游契约未关闭时可只读调查，但不得进入最终目标设计验收。

## 5. 协作接口

- Full-stack Developer 可实施性评审：Full-stack Developer D。
- QA / Reviewer：待分配，必须独立给出结论。
- Specialist：按需引入安全、数据库和 Fleet／Runtime 专项评审。
- 依赖任务：EAAGP-001 资产契约、EAAGP-002 岗位发布契约、EAAGP-003 权限矩阵。
- 需要 Human 决策：上架对象、跨租户可见性、获取／订阅／安装语义、重大权限和关键 ADR。

## 6. 交付物与验收

- `current-state-matrix.md`：REQ-MKT 10/10，含复用／扩展／新增／非范围分类和依据。
- `reuse-and-gap-analysis.md`、`architecture-design-package.md`、`cross-domain-contract-map.md`。
- `marketplace-state-machines.md`、`permission-matrix.md`、`action-contract-proposals.json`、`implementation-slices.md`、`acceptance-plan.md`。
- 连续时序、字段级 Schema／一致示例、清晰静态预览、独立 DESIGN-E0 runner、至少 MKT-01～18 场景及实际结构化结果。
- ADR／契约、Human 决策清单、交付报告和后续独立跨域 QA 报告；未执行的代码测试写 `NOT RUN`。
- 验收覆盖隐藏条目防泄露、审批后范围变化、禁止静默升级、下架历史、越权、审计和回滚。
- 完整文件边界、验证命令和证据上限以 [独立会话启动包](../../review/EAAGP-004/SESSION-LAUNCH-PACKAGE.md)为准。

## 7. 审批与状态

- 当前状态：REVIEW／CHANGES_REQUIRED（2026-11-09 Manager 评审 P1=11、P2=1；上游未决契约继续约束最终验收与实施）。
- Human 审批：2026-11-06，项目所有者通过会话回复“可以”批准设计 Task Order；不代表 MKT 需求、目标设计或 ADR 已批准。
- Manager 登记：Architect Agent D 已提交设计包，实际平台／实例未随完成报告登记；Manager 已独立复跑原 DESIGN-E0 并完成设计评审，未启动独立 QA 或生产实施。
- 评审证据：[Manager 设计评审](../../review/EAAGP-004/manager-design-acceptance.md)及[结构化结果](../../review/EAAGP-004/manager-design-acceptance-results.json)。
- 返工条件：关闭全部 P1／P2，重跑原 DESIGN-E0、Manager 检查、链接和基线校验；不得只修改总结或增加无风险价值的场景数量。
