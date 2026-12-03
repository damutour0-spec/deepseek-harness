# Task Order

## 1. 基本信息

- Task ID：ARCHIVE-2026-12-04
- Title：项目归档更新（2026-12-04，文档，只读 + 新增）
- Status：IN_PROGRESS
- Priority：文档入口；不改变生产状态
- Requirement IDs：无（归档任务）
- Background：最新项目归档停在 `docs/项目归档-2026-11-04.md`。此后 P0/P1 收口、四眼、AP-1/AP-2、主线合并、GOV-ORCA-001、C1 准备、D1-3 评审与 CI 修复都已发生，需要一份不把在途写成完成的入口。
- Objective：基于主线 `feat/eaagp001-ontology-skill` 与仍开放的 PR 证据，新增 `docs/项目归档-2026-12-04.md` 与本目录取材说明。
- Human Approver / Approval Date：任务单已授权 commit / push 本分支并开 PR 到 `feat/eaagp001-ontology-skill`。不授权生产操作。
- Manager / Integration Owner：协调者（Orca session `290fab1c-5063-49e0-8c6f-e7450e72e484`）
- Developer / Execution Platform：文档工程师（Grok）；worker `orca_session_id:6f751c22-9c3a-4487-8a36-19abb80b7c01`；task `task_289e666aa489`
- Base Commit / Branch / Worktree：本分支 `archive-2026-12-04` 已快进到 `origin/feat/eaagp001-ontology-skill` @ `fdc84d8` 后再提交。快进没有改历史归档。

## 2. Demo Scenario

- 用户与前置条件：不适用。无 UI。
- 演示步骤：打开 `docs/项目归档-2026-12-04.md`，按「已完成 / 在途 / NOT RUN」核对第九至十二条。
- 预期可见结果：一份可从主线路径点开的归档；PR #4–#7 的证据标明在对应分支上。
- 需要证明的权限、持久化或运行事实：无新的生产事实。
- UI / Demo / 文档参考：本目录 `取材说明.md`

## 3. Task Checklist

- [x] 完整业务切片：不适用（文档）
- [x] UI（不适用时说明）：不适用
- [x] API / Service：不改
- [x] DB / Migration：不改
- [x] 权限 / 安全 / 审计：不探测生产，不改 `.env.prod`
- [x] 联调 / 运行时：NOT RUN
- [x] 自动化测试：NOT RUN（纯文档）
- [x] 文档 / Demo：`docs/项目归档-2026-12-04.md` 与本目录

## 4. 技术边界

- 主责目录：`docs/项目归档-2026-12-04.md`、`.tasks/in-progress/ARCHIVE-2026-12-04/`
- 禁止修改目录：历史归档 `docs/项目归档-2026-11-04.md` 及更早归档；生产代码；`governance/`；`console/`；`.env.prod`
- 允许变化的 API / Schema / 事件 / Artifact / 权限：无
- 必须先更新的 ADR / 契约：无
- Dependencies / 外部条件：主线文档以 `fdc84d8` 为准；未合并证据以 PR #4–#7 的分支文件为准
- Environment：本 worktree。禁止 SSH 生产主机。

## 5. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | 九项事实 | 归档逐条给出 docs/ops、.tasks、PR 或 tag，并区分已完成 / 在途 / NOT RUN | 对照 `取材说明.md` | `docs/项目归档-2026-12-04.md` |
| AC-2 | 体例 | 含结论、证据边界、当前状态、后续优先级；文末指向《项目归档-2026-11-04》 | 阅读归档第十二节与文末 | 同文件 |
| AC-3 | 后续顺序 | C1 v3 双审 → 授权 A → 授权 B → PG（OBS-1 后）→ 生产准入 | 阅读第十二节 | 同文件 |
| AC-4 | 边界 | 不改历史归档；不把 v3、授权 A/B、T3/T4、CI 合并写成完成 | `git diff --stat fdc84d8` 仅新增上述路径 | 本 PR |

## 6. Deliverables 与验证命令

- 代码与 Migration：无
- 文档与 ADR：`docs/项目归档-2026-12-04.md`
- Demo 与报告：本 task-order 与 `取材说明.md`；PR 到 `feat/eaagp001-ontology-skill`
- 验收命令：

```powershell
git diff --stat fdc84d8 -- docs/项目归档-2026-12-04.md .tasks/in-progress/ARCHIVE-2026-12-04
```

## 7. 风险、未覆盖项与回滚

- Known Risks：PR #4 与 PR #6 与主线冲突；归档里的分支路径在合并前不能在 `fdc84d8` 上打开。
- Explicitly Out of Scope：生产部署、enforce、改 `.env.prod`、合并 PR #4–#7、重写历史归档、补写缺失的第二轮评审报告。
- Evidence Limits：见 `取材说明.md` 的缺口。Grok 第二轮 PASS 没有入库报告。C1 §9 生产 preflight 在 C1-IMAGE 证据中是 NOT RUN。v3 无成稿。
- Rollback：revert 本分支上的归档提交，或关闭 PR。无生产回滚。

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-12-04 | IN_PROGRESS | Grok（文档工程师） | 按主线 `fdc84d8` 与 PR #2–#7 写归档并开 PR | 本目录 |
