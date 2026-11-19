# Architect Assignment：EAAGP-002 岗位和发布中心

## 1. 任务信息

- Task ID：EAAGP-002
- 关联 Task Order：[岗位和发布中心详细设计差分与实施切片](./task-order.md)
- Requirement IDs：REQ-RBR-001～008；关联 REQ-AST-002～004、REQ-SEC-002～004、REQ-SEC-006～008、REQ-FLT-003～006、REQ-RUN-002～005、REQ-EVA-002～005
- Manager / Integration Owner：Manager Agent
- Architect Instance / Platform：Architect Agent B / Kimi Work coder，设计包已提交
- Priority：高
- Base Commit：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- Documentation Baseline：[基线清单](../../approved/FOUR-DOMAIN-DESIGN-BASELINE.json)
- 角色提示词：[Architect Agent 提示词与分工规范](../../../docs/collaboration/prompts/ARCHITECT-AGENT.md)

## 2. 要解决的架构问题

- 建立 REQ-RBR-001～008 的现状矩阵，核对 RoleDefinition、RolePackage、Compiler、Artifact、评估、审批、Release 和 Assignment。
- 明确精确依赖、确定性构建、contentDigest、评估绑定、审批失效和签名边界。
- 完整设计 Release 状态机、多节点灰度、暂停恢复、失败阻断、回滚与外部业务补偿边界。
- 区分申请受理、审批通过、Assignment 下发、Observed 回执和实际 ready，不把单节点证据扩展为生产证明。

## 3. 范围与边界

- 必须调查：岗位、构建、评估、审批、签名、Release、Fleet／Assignment、TaskRun、控制台、Migration 和测试。
- 只读：生产代码、Migration、节点 Artifact、签名配置、运行状态和其他任务文件。
- 允许编写：本任务设计文件及经批准的 ADR／契约草案。
- 明确非范围：真实生产发布、企业审批外部联调、长期 soak、实际节点代码修改。
- 参考实现：不允许。

## 4. 已有约束

- RolePackage、BuildArtifact 和已审批内容不可变；修改通过新版本完成。
- 评估、审批、发布和 TaskRun 绑定同一 Artifact contentDigest；Artifact 或范围变化按设计使旧审批失效。
- RuntimeAssignment 是发布与调度的最小权威单元；实例健康不等于 Assignment 可接单。
- 配置回滚不回滚运行中 TaskRun，也不补偿外部业务写入。
- EAAGP-001 提供资产契约，EAAGP-003 提供身份与权限矩阵，Fleet／Runtime 主责提供实机边界。

## 5. 协作接口

- Full-stack Developer 可实施性评审：Full-stack Developer B。
- QA / Reviewer：待分配，必须独立给出结论。
- Specialist：按需引入安全、数据库和 Fleet／Runtime 专项评审。
- 依赖任务：EAAGP-001、EAAGP-003；共享 `v1.ts`、`approvals.ts`、`fleet-v1.ts` 由 Manager 串行协调。
- 需要 Human 决策：重大发布状态、核心数据、重要权限和关键 ADR。

## 6. 交付物与验收

- `current-state-matrix.md`：REQ-RBR 8/8，含证据、差距和目标映射。
- `gap-analysis.md`、`architecture-design-package.md`、`release-state-machine.md`。
- `implementation-slices.md`、`acceptance-plan.md`、必要 ADR／契约和跨域时序。
- 交付报告和独立 QA 报告；实际未执行的代码测试写 `NOT RUN`。
- 验收覆盖非法流转、审批失效、签名篡改、重复命令、并发、灰度失败、回滚和证据分级。

## 7. 审批与状态

- 当前状态：REVIEW。
- Human 审批：2026-11-06，项目所有者第一次回复“可以”批准 Task Order，第二次回复“可以”确认启动第一批；不代表目标设计或 ADR 已批准。
- Manager 登记：Architect Agent B / Kimi Work coder；分支 `docs/EAAGP-002-role-release-gap-design`；Worktree `.tmp/worktrees/EAAGP-002`。
- 交付结果：八份设计交付物已提交并由 Manager 回收；待 Full-stack Developer B、独立 QA 和 Human 后续评审，不得视为 ACCEPTED。
