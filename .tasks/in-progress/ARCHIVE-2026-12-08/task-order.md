# Task Order

## 1. 基本信息

- Task ID：ARCHIVE-2026-12-08
- Title：项目归档刷新（B-1 部署窗口前夜，文档，只读 + 新增）
- Status：IN_PROGRESS
- Priority：文档入口；不改变生产状态
- Requirement IDs：无（归档任务）
- Background：最新项目归档停在 `docs/项目归档-2026-12-04.md`。此后授权 A、C1 enforce、CI 修复、候选入主、节点在线基线与 B-1 窗口准备都已发生，需要一份不把在途写成完成的入口。
- Objective：基于主线 `feat/eaagp001-ontology-skill` @ `87d6fe7`、`origin/integration/eaagp-20261207` @ `e8d5e80` 与本地未推送的 `64c0b11`，新增 `docs/项目归档-2026-12-08.md` 与本目录取材说明。
- Human Approver / Approval Date：任务单已授权 commit / push 本分支并开 PR 到 `feat/eaagp001-ontology-skill`。不授权生产操作。
- Manager / Integration Owner：协调者（Orca session `290fab1c-5063-49e0-8c6f-e7450e72e484`）
- Developer / Execution Platform：文档工程师（Grok）；worker `orca_session_id:c44d7346-98c6-4062-8031-b18c2792a0df`；task `task_56a65b791766`
- Base Commit / Branch / Worktree：本分支 `damutour0-spec/archive-2026-12-08` 已快进到 `origin/feat/eaagp001-ontology-skill` @ `87d6fe7` 后再提交。快进没有改历史归档。

## 2. Demo Scenario

- 用户与前置条件：不适用。无 UI。
- 演示步骤：打开 `docs/项目归档-2026-12-08.md`，按「已完成 / 在途 / NOT RUN」核对第一、五、八、九、十二节。
- 预期可见结果：一份可从主线路径点开的归档；integration 与未推送提交上的证据标明不在 `87d6fe7` 上。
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
- [x] 文档 / Demo：`docs/项目归档-2026-12-08.md` 与本目录

## 4. 技术边界

- 主责目录：`docs/项目归档-2026-12-08.md`、`.tasks/in-progress/ARCHIVE-2026-12-08/`
- 禁止修改目录：历史归档 `docs/项目归档-2026-12-04.md` 及更早归档；生产代码；`governance/`；`console/`；`.env.prod`
- 允许变化的 API / Schema / 事件 / Artifact / 权限：无
- 必须先更新的 ADR / 契约：无
- Dependencies / 外部条件：主线文档以 `87d6fe7` 为准；C1 enforce 与 B-1 部署包以 `e8d5e80` 为准；C-6/C-9/E-6 以本地 `64c0b11` 为准，并写明未推送
- Environment：本 worktree。禁止 SSH 生产主机。

## 5. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | 十一项事实 | 归档逐条给出 docs、.tasks、PR、tag 或提交，并区分已完成 / 在途 / NOT RUN | 对照 `取材说明.md` | `docs/项目归档-2026-12-08.md` |
| AC-2 | 体例 | 含结论、证据边界、当前状态、后续优先级；文末指向《项目归档-2026-12-04》 | 阅读归档第十一、十二节与文末 | 同文件 |
| AC-3 | 后续顺序 | B-1 窗口 → 生产 AC7/AC8 → E-6 签署 → 生产准入（Human 独立决策） | 阅读第十二节 | 同文件 |
| AC-4 | 边界 | 不改历史归档；不把 B-1 执行、生产 AC7/AC8、T3/T4 写成完成。dump 目录 700 与历史 bak 的 shred 按 owner 2026-12-04 的处置写成已完成 | `git diff --stat 87d6fe7` 仅新增上述路径 | 本 PR |

## 6. Deliverables 与验证命令

- 代码与 Migration：无
- 文档与 ADR：`docs/项目归档-2026-12-08.md`
- Demo 与报告：本 task-order 与 `取材说明.md`；PR 到 `feat/eaagp001-ontology-skill`
- 验收命令：

```powershell
git diff --stat 87d6fe7 -- docs/项目归档-2026-12-08.md .tasks/in-progress/ARCHIVE-2026-12-08
```

## 7. 风险、未覆盖项与回滚

- Known Risks：C1 enforce 与 B-1 文档不在主线上；`64c0b11` 未推送，GitHub 上的本 PR 打不开那些路径。tag `b1-r-0235596` 的远端存在性本会话没有用 `ls-remote` 复验成功。
- Explicitly Out of Scope：生产部署、enforce、改 `.env.prod`、合并 integration、推送 `64c0b11`、重写历史归档。
- Evidence Limits：见 `取材说明.md`。dump 目录在轮换窗口约 04:09Z 的快照是 755；owner 已于 2026-12-04 chmod 为 700 root:root。历史 `.env.prod.bak-*` 已由 owner 同日 `shred -u` 并复核无残留。1667/1667 不是最终 run 全绿。
- Rollback：revert 本分支上的归档提交，或关闭 PR。无生产回滚。

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-12-08 | IN_PROGRESS | Grok（文档工程师） | 按主线 `87d6fe7`、integration `e8d5e80` 与本地 `64c0b11` 写归档并开 PR | 本目录 |
