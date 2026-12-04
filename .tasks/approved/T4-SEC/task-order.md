# Task Order — T4-SEC

## 1. 基本信息

- Task ID：T4-SEC
- Title：SEC 平台 v2.1 扩展（Action/kind、Principal/Decision v2、审批、密钥、撤权）
- Status：READY
- Priority：P0
- Requirement IDs：REQ-SEC-001～008、M-05/M-06/M-07、ADR-8/10/13/14
- Background：v2.1 新增三类审批 kind、Principal/Decision 新类型、Manifest 签名、撤权联动（Human 2026-11-11 批准）。
- Objective：SEC 侧完成注册/审批/Decision/密钥/撤权扩展并自测通过。
- Human Approver / Approval Date：Human / 2026-11-11
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：SEC 主责（待登记）
- Base Commit / Branch / Worktree：待登记

## 2. Demo Scenario

- 前置：C-01~C-07 增量扩展通过（T4-CGATE）。
- 步骤：提交 `market-agent-grant` 审批 → 校验 payloadHash/过期/职责分离 → 生成 Grant → 撤销 Grant → Lease 失效 → 运行中会话终止。
- 预期：新 kind 审批可走通；撤权后新任务 DENY、运行中终止。
- 参考：`architect/module-impact-plans/sec.md`、`architect/usage-grant-contract.md`。

## 3. Task Checklist

- [ ] Action/kind 注册（`market-listing-review`/`market-agent-grant`/`market-automation-subscribe`）
- [ ] Principal v2（ORG_POSITION/DSH_RESOURCE）
- [ ] Decision v2（grant/revoke/subscribe/terminate/review/dispatch）
- [ ] 审批创建 API + payloadHash/expiry/职责分离/nonce 校验
- [ ] 密钥/信任库（Manifest/Lease/ToolGrant/Ready）
- [ ] 撤权联动（Grant 撤销→Lease/ToolGrant 失效→终止推送）
- [ ] 审计事件扩展
- [ ] 自动化测试

## 4. 技术边界

- 主责目录：`governance/src/{auth,policy,approvals,v1}.ts`、`governance/src/release-signing.ts`、`governance/db/migration-*`
- 禁止修改目录：AST/RBR 主责目录、MKT 新增目录
- 允许变化的 API / Schema：Action 注册表、Principal/Decision schema、审批 API、审计事件、密钥表
- 必须先更新的 ADR / 契约：ADR-8/10/13/14（已批准）
- Dependencies：T4-CGATE

## 5. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | REQ-SEC-004 | 三类 kind 审批可创建/决策/消费 | E2 测试 | 测试报告 |
| AC-2 | C-02 | Principal/Decision v2 向后兼容 | 契约测试 | 结果 |
| AC-3 | M-07 | 撤权后运行中会话终止 | E2 测试 | 证据 |
| AC-4 | REQ-SEC-008 | 审计事件含新类型 | E2 | 审计导出 |

## 6. Deliverables 与验证命令

- 代码/Migration/测试/文档
```powershell
npm test -- --filter sec
python .tasks/review/cross-domain-joint-review-check.py
```

## 7. 风险、未覆盖项与回滚

- Known Risks：Principal/Decision schema 变更破坏既有调用方。
- Explicitly Out of Scope：UI/UX（由本模块 Product Designer Agent 交付）。
- Evidence Limits：E2 测试，非生产验收。
- Rollback：关闭 v2 解析回退 v1。

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-11 | READY | Manager | Human 批准；待登记 Assignment | 本文件 |

## 9. 2026-12-04 设计处置注记（追加；不改上文）

- **不标 SUPERSEDED**：本单保留为产品目标。
- **已交付追认**：SEC 审批（7 路由／3 表）、撤权、四眼（2026-12-02 两链 2/2/2、SoD、payloadHash=MATCH）已验收；Action 注册表 183 条。
- **保留排期（安全前置）**：PEP 全路由覆盖仍不足——2026-11-17 S0 实测 357 条业务路由仅 2 条走 PDP、341 条仅全局认证、0 条 security 元数据；路由 PEP 与高危路由调用者校验单列安全硬化卡。
- 依据：[dsh-advisory-opinion-2026-12-04.md](../../review/dsh-advisory-opinion-2026-12-04.md) §4；[s0-contract-route-decision.md](../../review/EAAGP-003/s0-contract-route-decision.md)、[d01-d08-implementation-2026-11-17.md](../../review/EAAGP-003/d01-d08-implementation-2026-11-17.md)。
