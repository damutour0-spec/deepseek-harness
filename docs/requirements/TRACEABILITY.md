# 需求—任务追踪表

本表用于从需求域反查 Task Order。四个详细设计差分任务已于 2026-11-06 获得 Human 审批；EAAGP-001～003 的设计包已提交评审，EAAGP-004 为 `READY`，其余领域尚未排期。首个实施 Task Order **EAAGP-101**（数字资产中心 Studio）已于 2026-11-09 获 Human 按 M-4 追溯授权。任务审批、设计交付或评审均不代表对应能力已经实现。截至 2026-11-10，跨域门禁 C-01～C-07 已全部 PASS（DESIGN_ALIGNED），EAAGP-004 Manager 设计评审 PASS；独立 QA、Human 目标设计验收、实施 Task Order 与生产实施仍未执行。

| 需求域 | 需求文档 | Task ID / 状态 | Task Order | 验收记录 |
|---|---|---|---|---|
| AST | [资产中心](./REQ-AST-asset-center.md) | EAAGP-001 / REVIEW（跨域门禁已关闭） | [详细设计差分](../../.tasks/review/EAAGP-001/task-order.md) | C-01～C-07 PASS（DESIGN_ALIGNED）；QA／Human 未验收 |
| KCX | [知识与企业上下文](./REQ-KCX-knowledge-context.md) | 尚未排期 | — | — |
| RBR | [岗位、构建与发布](./REQ-RBR-role-build-release.md) | EAAGP-002 / REVIEW（跨域门禁已关闭） | [详细设计差分](../../.tasks/review/EAAGP-002/task-order.md) | C-01～C-07 PASS（DESIGN_ALIGNED）；QA／Human 未验收 |
| FLT | [Fleet 与运行时](./REQ-FLT-fleet-runtime.md) | 尚未排期 | — | — |
| RUN | [任务与运行证据](./REQ-RUN-task-evidence.md) | 尚未排期 | — | — |
| EVA | [评估与运营](./REQ-EVA-evaluation-operations.md) | 尚未排期 | — | — |
| SEC | [安全、权限与审计](./REQ-SEC-security-audit.md) | EAAGP-003 / REVIEW（跨域门禁已关闭） | [详细设计差分](../../.tasks/review/EAAGP-003/task-order.md) | C-01～C-07 PASS（DESIGN_ALIGNED）；SEC Manager P1=0／P2=0；QA／Human 未验收 |
| UI | [管理控制台](./REQ-UI-console.md) | 尚未排期 | — | — |
| NFR | [可靠性、部署与运维](./REQ-NFR-reliability-operations.md) | 尚未排期 | — | — |
| PILOT | [质量异常分析试点](./REQ-PILOT-quality-analysis.md) | 尚未排期 | — | — |
| MKT | [Enterprise Agent Marketplace](./REQ-MKT-enterprise-agent-marketplace.md) | EAAGP-004 / REVIEW（Manager-PASS，待独立 QA） | [详细设计差分](../../.tasks/approved/EAAGP-004/task-order.md) | Manager 设计评审 PASS（P1=0 P2=0）；独立 QA／Human 未验收 |

### 实施 Task Order（与设计任务分离）

| Task ID | 类型 | 需求域 | Requirement IDs | 状态 | Task Order | 验收记录 |
|---|---|---|---|---|---|---|
| EAAGP-101 | 实施（Studio 端到端） | AST | REQ-AST-001～009；关联 REQ-SEC-001～003/008、REQ-RBR-001～003、REQ-UI-001～007 | IMPLEMENTED（待独立 QA／Human 验收） | [Task Order](../../.tasks/approved/EAAGP-101-STUDIO-IMPL/task-order.md) | Developer A/B/C/D 已提交并集成（T4-1）；独立 QA／Human 未验收 |

条目级 Requirement↔子任务映射以 EAAGP-001 设计交付物 `current-state-matrix.md` 为准；本表维护任务级状态。

## 维护规则

1. Task Order 创建后登记 Task ID、状态和相对链接；需求条目级追踪可在 Task Order 中列出完整 Requirement ID。
2. 任务状态与 `.tasks/` 目录保持一致；完成集成后补充 QA、集成和 Human 验收记录。
3. “尚未排期”不代表未实现，也不代表已实现；当前完成度始终查看最新项目归档。
4. 需求合并、废弃或替代时保留原 ID，并记录新需求或 ADR 链接，不删除历史追踪。
