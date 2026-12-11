# Task Order — T4-RUN

## 1. 基本信息

- Task ID：T4-RUN
- Title：TaskRun 状态机 v2、Lease、证据
- Status：READY
- Priority：P0
- Requirement IDs：REQ-RUN-*、ADR-9/14
- Background：v2.1 需 AWAITING_REVIEW/TERMINATION_* 与 SessionLease（Human 2026-11-11 批准）。
- Objective：状态机/Lease/证据可用。
- Human Approver / Approval Date：Human / 2026-11-11
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：RUN 主责（待登记）

## 2. Demo Scenario

- 步骤：创建 Task → 调度 → RUNNING → 高风险 AWAITING_REVIEW → 复核 → 终止（安全点/partial）。
- 参考：`architect/immediate-termination.md`。

## 3. Task Checklist

- [ ] TaskRun 状态机 v2
- [ ] Lease 表与 API
- [ ] 终止安全点/partial
- [ ] 证据回写
- [ ] 测试

## 4. 技术边界

- 主责目录：`governance/src/fleet-v1.ts`、`governance/db/migration-*`、`node-agent/node-agent.mjs`
- 禁止修改目录：SEC 注册表、MKT 新增目录
- 允许变化的 API / Schema：TaskRun 状态机、Lease、证据
- 必须先更新的 ADR / 契约：ADR-9/14（已批准）
- Dependencies：T4-SEC / T4-FLT

## 5. Acceptance Criteria

| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | AWAITING_REVIEW 可进入/退出 | E2 | 测试 |
| AC-2 | 终止安全点/partial | E2 | 证据 |
| AC-3 | Lease 到期 fail-closed | E2 | 测试 |

## 6. Deliverables 与验证命令

```powershell
npm test -- --filter run
```

## 7. 风险、未覆盖项与回滚

- Known Risks：状态机扩展破坏旧流转。
- Explicitly Out of Scope：UI/UX（本模块 Product Designer 交付）。
- Rollback：保留旧状态路径。

## 8. 状态记录

| 2026-11-11 | READY | Manager | Human 批准；待登记 | 本文件 |
