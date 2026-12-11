# Task Order — T4-MKT

## 1. 基本信息

- Task ID：T4-MKT
- Title：Listing/ListingRevision、UsageGrant、AutomationSubscription
- Status：READY
- Priority：P1
- Requirement IDs：REQ-MKT-001～010、M-01～M-08、ADR-8/13
- Background：v2.1 新增市场对象（Human 2026-11-11 批准）。
- Objective：上架/授权/订阅闭环可用。
- Human Approver / Approval Date：Human / 2026-11-11
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：MKT 主责（待登记）

## 2. Demo Scenario

- 步骤：上架 Listing → 审核 → 申请 Grant → 审批 → Grant ACTIVE → 申请订阅 → 审批。
- 参考：`architect/usage-grant-contract.md`、`automation-subscription-contract.md`。

## 3. Task Checklist

- [ ] Listing/Revision 表与 API
- [ ] UsageGrant 表与 API
- [ ] AutomationSubscription 表与 API
- [ ] 审批联动
- [ ] 测试

## 4. 技术边界

- 主责目录：`governance/src/market/`、`governance/db/migration-*`
- 禁止修改目录：SEC 注册表、FLT 主责目录
- 允许变化的 API / Schema：Listing/Grant/Subscription
- 必须先更新的 ADR / 契约：ADR-8/13（已批准）
- Dependencies：T4-SEC / T4-FLT

## 5. Acceptance Criteria

| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | 上架→审核→发布 | E2 | 测试 |
| AC-2 | Grant 授权到组织岗位 | E2 | 测试 |
| AC-3 | Subscription 创建/审批 | E2 | 测试 |

## 6. Deliverables 与验证命令

```powershell
npm test -- --filter market
```

## 7. 风险、未覆盖项与回滚

- Known Risks：与 SEC 审批耦合。
- Explicitly Out of Scope：UI/UX（本模块 Product Designer 交付）。
- Rollback：Grant/Subscription 表可逆。

## 8. 状态记录

| 2026-11-11 | READY | Manager | Human 批准；待登记 | 本文件 |
