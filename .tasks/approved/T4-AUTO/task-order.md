# Task Order — T4-AUTO

## 1. 基本信息

- Task ID：T4-AUTO
- Title：Scheduler / ExecutionPool / 配额 / 复核 / 停用
- Status：READY
- Priority：P1
- Requirement IDs：REQ-RUN-*、ADR-9
- Background：Event 模式需调度器（Human 2026-11-11 批准）。
- Objective：订阅→调度→Task→复核→终止可用。
- Human Approver / Approval Date：Human / 2026-11-11
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：AUTO 主责（待登记）

## 2. Demo Scenario

- 步骤：创建订阅 → 审批 → 触发 → 调度到池 → 建 Task → 高风险复核 → 停用终止。
- 参考：`architect/scheduling-and-capacity.md`。

## 3. Task Checklist

- [ ] Scheduler
- [ ] ExecutionPool 调度
- [ ] 配额/排队/TTL
- [ ] 复核
- [ ] 停用终止
- [ ] 测试

## 4. 技术边界

- 主责目录：`governance/src/automation/`
- 禁止修改目录：SEC 注册表、FLT/RUN 主责目录
- 允许变化的 API / Schema：Scheduler/ExecutionPool/配额
- 必须先更新的 ADR / 契约：ADR-9（已批准）
- Dependencies：T4-MKT / T4-FLT / T4-RUN

## 5. Acceptance Criteria

| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | 触发幂等不重复建 Task | E2 | 测试 |
| AC-2 | 无容量排队/TTL 拒绝 | E2 | 测试 |
| AC-3 | 停用即终止 | E2 | 证据 |

## 6. Deliverables 与验证命令

```powershell
npm test -- --filter automation
```

## 7. 风险、未覆盖项与回滚

- Known Risks：调度组件运维。
- Explicitly Out of Scope：UI/UX（本模块 Product Designer 交付）。
- Rollback：暂停订阅，回退到手动 Task。

## 8. 状态记录

| 2026-11-11 | READY | Manager | Human 批准；待登记 | 本文件 |

## 9. 2026-12-04 设计处置注记（追加；不改上文）

- **不标 SUPERSEDED**：本单保留为产品目标，按实现现状追认，移出「待冻结评审」清单。
- **已交付追认**：TC-AUTO-01（派发键去重／TTL／重试分类／死信不可关闭）代码级 QA PASS（[final-acceptance](../../review/EAAGP-004-v2/qa/final-acceptance.md)；[acceptance-2026-11-13](../../review/EAAGP-004-v2/decisions/acceptance-2026-11-13.md) §6）。
- **保留排期**：FLT→AUTO `tool_state` 自动接线（QA 终验 P2 项）另开实现卡；Event 订阅调度依赖 MKT 市场链，随 2026-12-01「市场链暂不完成」标 **DEFERRED**，不取消。
- 依据：[dsh-advisory-opinion-2026-12-04.md](../../review/dsh-advisory-opinion-2026-12-04.md) §4；[post-p1-decisions-2026-12-01.md](../../../docs/ops/post-p1-decisions-2026-12-01.md)。
