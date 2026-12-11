# Task Order — T4-FLT

## 1. 基本信息

- Task ID：T4-FLT
- Title：DSHResource / attestation / 执行池
- Status：READY
- Priority：P0
- Requirement IDs：REQ-FLT-*、ADR-10
- Background：只有已注册 DSH 资源可见市场；需 DSHResource 实体与 attestation（Human 2026-11-11 批准）。
- Objective：资源注册/证明/池/容量可用，市场门禁生效。
- Human Approver / Approval Date：Human / 2026-11-11
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：FLT 主责（待登记）

## 2. Demo Scenario

- 步骤：注册 DSH 资源（mTLS+节点密钥+tenant）→ 上报 attestation → 池可用性 → 未注册资源目录空/403。
- 参考：`architect/execution-pool-and-dsh-registration.md`。

## 3. Task Checklist

- [ ] DSHResource 表与 API
- [ ] attestation（mTLS/节点身份/tenant）
- [ ] 复证/轮换/吊销
- [ ] ExecutionPool（标签/容量）
- [ ] 市场门禁（未注册不可见/403）
- [ ] 测试

## 4. 技术边界

- 主责目录：`governance/src/fleet-v1.ts`、`governance/db/migration-*`、`node-agent/`
- 禁止修改目录：SEC 注册表、MKT 新增目录
- 允许变化的 API / Schema：DSHResource、attestation、ExecutionPool
- 必须先更新的 ADR / 契约：ADR-10（已批准）
- Dependencies：T4-SEC

## 5. Acceptance Criteria

| ID | 条件 | 验证 | 证据 |
|---|---|---|---|
| AC-1 | 未注册资源不返回目录 | E2 | 测试 |
| AC-2 | attestation 过期 fail-closed | E2 | 测试 |
| AC-3 | 池容量/标签可查询 | E2 | API 结果 |

## 6. Deliverables 与验证命令

```powershell
npm test -- --filter fleet
```

## 7. 风险、未覆盖项与回滚

- Known Risks：证书/密钥生命周期。
- Explicitly Out of Scope：UI/UX（本模块 Product Designer 交付）。
- Rollback：回退 attestation 强制（审计告警）。

## 8. 状态记录

| 2026-11-11 | READY | Manager | Human 批准；待登记 | 本文件 |

## 9. 2026-12-04 设计处置注记（追加；不改上文）

- **不标 SUPERSEDED**：本单保留为产品目标。
- **已交付追认**：TC-FLT-01/02（工具事件 WAL／≤1s 上报／重放／三态）PASS；S1b（DSHResource／attestation）见 [s1b-completion-report.md](./s1b-completion-report.md)。
- **保留排期**：机器级 `RESIDENT_CONFIG`／开机复核（节点卡 0008，PARTIAL：无管理员权限）转节点维护窗口；与 Event 市场链消费相关的池容量验收随 2026-12-01 排序后移（**DEFERRED**，不取消）。
- 依据：[dsh-advisory-opinion-2026-12-04.md](../../review/dsh-advisory-opinion-2026-12-04.md) §4；[P1 结项记录](../../../docs/planning/EAAGP-PHASE2-P1-结项记录-2026-11-27.md) §3–4。
