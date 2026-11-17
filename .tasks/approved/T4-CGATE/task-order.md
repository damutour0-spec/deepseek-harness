# Task Order — T4-CGATE

## 1. 基本信息

- Task ID：T4-CGATE
- Title：C-01～C-07 跨域门禁增量扩展（注册表/schema/向量/顺序）
- Status：READY
- Priority：P0
- Requirement IDs：M-01～M-08、D1～D6、ADR-8～14
- Background：v2.1 引入新 Action/kind/主体/签名，需对已冻结门禁做增量扩展（Human 2026-11-11 批准）。
- Objective：完成 C-01/02/03/05/06/07 增量扩展并通过机读检查；C-04 按已补参落地。
- Human Approver / Approval Date：Human / 2026-11-11
- Manager / Integration Owner：Manager Agent
- Developer / Execution Platform：SEC 主责（待 Human 启动独立会话登记）
- Base Commit / Branch / Worktree：待登记

## 2. Demo Scenario

- 用户与前置条件：v2.1 ADR-8～14 已批准（2026-11-11）。
- 演示步骤：注册 `mkt.*`/`dsh.*` Action → Principal/Decision schema v2 → 三 kind 注册 → 幂等向量 → Migration 顺序 → 跑机读检查。
- 预期可见结果：`overall=DESIGN_ALIGNED open=0 designAligned=7`。
- 需证明：新 Action 被 PEP 识别；schema v2 向后兼容；顺序无抢跑。
- 参考：[C-01~C-07 增量复核](../../review/EAAGP-004-v2/C-01-C-07-incremental-review.md)。

## 3. Task Checklist

- [ ] C-01 新增 `mkt.*`/`dsh.*` Action + `market-install` 退役标记
- [ ] C-02 Principal/Decision schema v2（向后兼容）
- [ ] C-03 三 kind 注册与 payload 校验
- [ ] C-04 运行中会话/DSH 资源撤权参数落地
- [ ] C-05 MKT 幂等向量
- [ ] C-06 Manifest 引用 RBR/AST digest
- [ ] C-07 Migration 顺序更新
- [ ] 机读检查 PASS

## 4. 技术边界

- 主责目录：`.tasks/review/EAAGP-003/`、`docs/adr/`、`.tasks/review/validation/`
- 禁止修改目录：生产代码、Migration（本任务只做设计/注册表提案）；**不得触碰** `bundles/permission-pep/*`、`docs/architecture/*`（其他会话/文档产物）
- 允许变化的 API / Schema：Action 注册表、Principal/Decision schema、幂等向量、顺序 JSON
- **新增（2026-11-11，Manager 确认）**：`action-registry.schema.json` 的 domain 枚举与 action.pattern、`cross-domain-joint-review-check.py:57` 的 canonical_pattern **可扩展**以支持 `dsh.*`（属本任务设计层必要改动）
- 必须先更新的 ADR / 契约：ADR-8～14（已批准）
- Dependencies：无

## 5. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | C-01 | 新 Action 全部登记且有旧名映射 | 机读检查 | 注册表 diff |
| AC-2 | C-02 | schema v2 旧字段保留、新字段可解析 | 契约测试 | schema diff |
| AC-3 | C-04 | 撤权参数含运行中会话/DSH 资源 | 人工核对 | 参数表 |
| AC-4 | C-01～07 | 机读检查 PASS | 命令 | 结果 JSON |

## 6. Deliverables 与验证命令

- 注册表/schema/向量/顺序更新（提案）
- 验收命令：
```powershell
python .tasks/review/cross-domain-joint-review-check.py
```

## 7. 风险、未覆盖项与回滚

- Known Risks：schema v2 破坏既有调用方 → 新版本并行 + 灰度。
- Explicitly Out of Scope：生产代码实现。
- Evidence Limits：设计层，非运行时验证。
- Rollback：回退 schema 解析到 v1。

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-11 | READY | Manager | Human 批准；待登记 Assignment | 本文件 |
| 2026-11-11 | ASSIGNED | Manager | Agent 已反馈：win32 / Git Bash / Python 3.15.1 / Node v24.18.0；工作目录 `E:\work\deepseek harness`；基线 `feat/eaagp001-ontology-skill` @ `b65b784`；注册表 132 Action 可解析；门禁基线 PASS；未 commit/push | Agent 6 项核对 |
| — | 确认 | Manager | ① `dsh.*` schema/checker 扩展**获准**；② 只改主责目录，**不碰** `bundles/*`/`docs/architecture/*`；③ results.json 刷新属预期 | Agent 3 问 |
