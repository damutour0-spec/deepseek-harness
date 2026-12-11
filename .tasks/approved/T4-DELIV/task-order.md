# Task Order — T4-DELIV

## 1. 基本信息

- Task ID：T4-DELIV
- Title：ReleaseManifest / SessionManifest / Loader / Ready 证据
- Status：READY
- Priority：P1
- Requirement IDs：DD-24～DD-31、ADR-11
- Background：版本固定 + 类型化交付（Human 2026-11-11 批准）。
- Objective：Manifest 签发/验签/装载/Ready 证据可用。
- Human Approver / Approval Date：Human / 2026-11-11
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：DELIV 主责（待登记）

## 2. Demo Scenario

- 步骤：发布 ReleaseManifest → 会话生成 SessionManifest → DSH 装载 → 强制项失败不 Ready → 重试 Ready → 证据。
- 参考：`architect/resource-manifest-contract.md`、`ready-evidence-schema.md`。

## 3. Task Checklist

- [ ] ReleaseManifest/SessionManifest schema
- [ ] 签名/验签/防重放
- [ ] Loader/装载
- [ ] Ready 证据
- [ ] 测试

## 4. 技术边界

- 主责目录：`governance/src/delivery/`、`node-agent/`
- 禁止修改目录：SEC 注册表、AST 主责目录
- 允许变化的 API / Schema：Manifest/Lease/ReadyEvidence
- 必须先更新的 ADR / 契约：ADR-11（已批准）
- Dependencies：T4-ASSET / T4-GW

## 5. Acceptance Criteria

| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | Manifest 签名可验 | E2 | 测试 |
| AC-2 | 强制项失败不 Ready | E2 | 测试 |
| AC-3 | Ready 证据可校验 | E2 | 证据 |

## 6. Deliverables 与验证命令

```powershell
npm test -- --filter delivery
```

## 7. 风险、未覆盖项与回滚

- Known Risks：DSH 能力待验证（V-01/V-02）。
- Explicitly Out of Scope：UI/UX（本模块 Product Designer 交付）。
- Rollback：关闭会话装载，回退旧激活。

## 8. 状态记录

| 2026-11-11 | READY | Manager | Human 批准；待登记 | 本文件 |
