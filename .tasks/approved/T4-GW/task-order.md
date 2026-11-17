# Task Order — T4-GW

## 1. 基本信息

- Task ID：T4-GW
- Title：Tool Gateway、ToolGrant、三执行模式
- Status：READY
- Priority：P1
- Requirement IDs：DD-26、ADR-12
- Background：工具统一引用 + 本地执行受控（Human 2026-11-11 批准）。
- Objective：Gateway 注册/授权/ToolGrant/本地 PEP 可用。
- Human Approver / Approval Date：Human / 2026-11-11
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：GW 主责（待登记）

## 2. Demo Scenario

- 步骤：注册三模式工具 → 会话申请 ToolGrant → 本地 PEP 校验 → GATEWAY 代理/LOCAL 执行/CONNECTOR → 撤销。
- 参考：`architect/tool-execution-modes.md`。

## 3. Task Checklist

- [ ] Gateway 注册
- [ ] ToolGrant 签发/校验
- [ ] 本地 PEP
- [ ] 三模式
- [ ] 测试

## 4. 技术边界

- 主责目录：`governance/src/`（gateway）、`mcp-connectors/`
- 禁止修改目录：SEC 注册表、AST 主责目录
- 允许变化的 API / Schema：ToolGateway/ToolGrant
- 必须先更新的 ADR / 契约：ADR-12（已批准）
- Dependencies：T4-SEC

## 5. Acceptance Criteria

| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | ToolGrant 短 TTL 生效 | E2 | 测试 |
| AC-2 | 本地工具参数约束生效 | E2 | 测试 |
| AC-3 | GATEWAY 审计完整 | E2 | 审计 |

## 6. Deliverables 与验证命令

```powershell
npm test -- --filter gateway
```

## 7. 风险、未覆盖项与回滚

- Known Risks：本地执行器可信性。
- Explicitly Out of Scope：UI/UX（本模块 Product Designer 交付）。
- Rollback：关闭 LOCAL 模式，仅 GATEWAY。

## 8. 状态记录

| 2026-11-11 | READY | Manager | Human 批准；待登记 | 本文件 |
