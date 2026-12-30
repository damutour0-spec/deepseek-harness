# EAAGP 任务目录

本目录保存开发 Task Order、交付报告、QA 报告和小型审查证据。需求基线位于 `docs/requirements/`，本目录不替代需求文档。

## 目录

- `backlog/`：已记录但未完成审批的任务。
- `approved/`：Task Order 已审批、可分配的任务，对应 `READY`。
- `in-progress/`：已分配并正在开发，包含 `ASSIGNED / IN_PROGRESS / BLOCKED / REJECTED`。
- `review/`：Developer 已提交，等待或正在进行独立 QA。
- `integration/`：QA 已通过，等待或正在进行 Manager 集成验收。
- `completed/`：集成和 Human 最终业务验收均完成。
- `templates/`：统一任务与报告模板。

## 当前安排

- **[四领域详细设计差分任务总安排](./approved/FOUR-DOMAIN-DESIGN-PLAN.md)**：统一任务顺序、交付包、跨域契约和验收门禁。
- [完整代码与文档基线清单](./approved/FOUR-DOMAIN-DESIGN-BASELINE.json)：固定当前 HEAD 和相关工作区文档的 SHA-256。
- [第一批 Manager 跨域集成审查记录](./review/manager-integration-review.md)：已对齐方向、待收口契约和后续评审门禁。
- 可验证设计入口：[EAAGP-001](./review/EAAGP-001/verification-guide.md)、[EAAGP-002](./review/EAAGP-002/verification-guide.md)、[EAAGP-003](./review/EAAGP-003/verification-guide.md)；含时序、数据契约、界面预览和实际场景结果。
- [DESIGN-E0 验证工具与复现命令](./review/validation/README.md)：当前 12/12 数据检查、26/26 核心场景 PASS；不替代生产实现测试。
- [EAAGP-101 Studio 实施 Task Order](./approved/EAAGP-101-STUDIO-IMPL/task-order.md)：Human 2026-11-09 按 M-4 追溯授权；开发部分完成，待前端归属核实、T4-1 集成、独立 QA 与 Human 验收。

| Task ID | 领域 | 状态 | Task Order | Architect 分工 |
|---|---|---|---|---|
| EAAGP-001 | 数字资产中心详细设计差分 | REVIEW（跨域门禁已关闭） | [任务单](./review/EAAGP-001/task-order.md) | [Architect Agent A](./review/EAAGP-001/architect-assignment.md) |
| EAAGP-002 | 岗位和发布中心详细设计差分 | REVIEW（跨域门禁已关闭） | [任务单](./review/EAAGP-002/task-order.md) | [Architect Agent B](./review/EAAGP-002/architect-assignment.md) |
| EAAGP-003 | 权限与审计详细设计差分 | REVIEW（跨域门禁已关闭） | [任务单](./review/EAAGP-003/task-order.md) | [Architect Agent C](./review/EAAGP-003/architect-assignment.md) |
| EAAGP-004 | Enterprise Agent Marketplace 详细设计与差分实施路线 | REVIEW（Manager-PASS，待独立 QA） | [任务单](./approved/EAAGP-004/task-order.md) | [Architect Agent D](./approved/EAAGP-004/architect-assignment.md) |

以上任务已于 2026-11-06 获得 Human 审批。截至 2026-11-10，跨域门禁 C-01～C-07 已全部 PASS（DESIGN_ALIGNED），EAAGP-001～003 保持 REVIEW（待 Human 目标设计验收）；EAAGP-004 Manager 设计评审 PASS（待独立 QA）。独立 QA、Human 目标设计验收、实施 Task Order 批准与生产实施仍未执行。

实施任务：数字资产中心六个 Studio 端到端实施已另建 [EAAGP-101 实施 Task Order](./approved/EAAGP-101-STUDIO-IMPL/task-order.md)（IMPLEMENTED，待独立 QA／Human 验收），为 EAAGP-001 设计任务的实施阶段；Developer A/B/C/D 已完成并集成（T4-1），独立 QA 与 Human 验收仍未执行。

> **2026-12-04 设计处置**：EAAGP-004（v1）已标 SUPERSEDED（被 EAAGP-004-v2 取代），见 [SUPERSEDED.md](./review/EAAGP-004/SUPERSEDED.md)；EAAGP-001～003 待按 Dev U/C 清单 rebase 后修订冻结，修正清单见 [dsh-u01-u12-correction-list.md](./review/dsh-u01-u12-correction-list.md)，处置意见见 [dsh-advisory-opinion-2026-12-04.md](./review/dsh-advisory-opinion-2026-12-04.md)。已结项单移出可分配队列的登记见意见附录。

> **2026-12-30 多 Bot 协作契约升级与旧草案替代声明**：未合入主干的历史草案 `ADR-0013` 与 `ORCA-PILOT-001` 已正式标记为 **`superseded`**，由 [07-MULTI-BOT-OPERATIONS.md](../docs/collaboration/07-MULTI-BOT-OPERATIONS.md) 与 [BOT-REGISTRY.md](../docs/collaboration/BOT-REGISTRY.md) 替代（不修改历史草案内容）。多 Bot 运行态的五平面分工、L0/L1/L2 自治、≤15 行 Resume Card 与总览板字段均以 `07` 为准；本目录任务归档与 `01–06` 基线底线维持不变。

## 使用规则

1. 每个任务建立 `<Task-ID>/task-order.md`，Task ID 建议使用 `EAAGP-NNN`，全项目唯一且不复用。
2. 任务只保留一份权威 Task Order；状态变化时移动任务目录并更新链接，不复制多份冲突版本。
3. Task Order 必须引用 Requirement ID；未完成 Human 审批不得进入 `approved/`。
4. 大型日志、运行时证据和敏感材料放 `.runtime/` 或 `.tmp/`，任务目录只记录路径和摘要；不得提交秘密、私钥、令牌或敏感业务原文。
5. 任务取消可保留在原目录并标记 `CANCELLED`，或在任务内记录取消原因后归档；不得删除历史审批和验收事实。
6. 新任务从 `templates/` 复制对应模板。具体流程见 `docs/collaboration/01-COLLABORATION-STANDARD.md`。
