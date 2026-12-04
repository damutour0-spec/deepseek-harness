# Task Order AP-2-EVIDENCE-WRITE-BACK

## 1. 基本信息

- Task ID：AP-2-EVIDENCE-WRITE-BACK
- Title：AP-2 服务器证据副本回写 §15
- Status：REVIEW
- Priority：P1
- Requirement IDs：AP-2 / AP-4 / O-1
- Background：`docs/ops/ap-2-execution-evidence.md` §15.3 记录服务器副本仍是 §15 追加前快照，目录清单未回写进仓库。
- Objective：只读复核 `/opt/eaagp/evidence/ap-2-apply/`，把路径、文件清单、哈希、`750` 权限和 `sha256sum -c` 结果追加到 §15。
- Human Approver / Approval Date：任务授权本次仓库回写、commit、push，并开 PR 到 `feat/eaagp001-ontology-skill`（2026-12-04）
- Manager / Integration Owner：Manager 集成
- Developer / Execution Platform：Grok worker
- Base Commit / Branch / Worktree：`fdc84d8` / `ap-2-write-back` / 当前 worktree

## 2. Demo Scenario

- 用户与前置条件：文档读者对照 §14.9 / §15.2 / §15.3 与本节新增 §15.4。
- 演示步骤：打开 §15.4 的 34 行清单，并用同目录 `logs/prod-readonly-20261204.txt` 复核 sha256。
- 预期可见结果：目录仍为 `750 root:root`；manifest 与服务器副本哈希不变；`sha256sum -c` 为 33 OK / 1 FAILED（历史记录）。
- 需要证明的权限、持久化或运行事实：生产侧只读；服务器副本未改。
- UI / Demo / 文档参考：`docs/ops/ap-2-execution-evidence.md` §14、§15；`docs/ops/README.md` 2026-12-03 AP-2/AP-4 行。

## 3. Task Checklist

- [x] 文档：§15.4 append-only
- [x] 生产只读清单、权限、sha256
- [x] 证据：本目录 task-order、回写说明、命令输出
- [x] UI（不适用）
- [x] API / Service（不适用）
- [x] DB / Migration（不适用，未写库）
- [x] 权限 / 安全 / 审计：未读 secret 正文，未做生产写
- [ ] 联调 / 运行时：T3/T4 仍 NOT RUN，不在本次范围
- [ ] 自动化测试：文档回写，无新测试

## 4. 技术边界

- 主责目录：`docs/ops/ap-2-execution-evidence.md`；`.tasks/in-progress/AP-2-EVIDENCE-WRITE-BACK/`
- 禁止修改目录：生产主机任何路径；除上述文件外的仓库文件
- 允许变化的 API / Schema / 事件 / Artifact / 权限：无
- 必须先更新的 ADR / 契约：无
- Dependencies / 外部条件：SSH 只读 `cocomao@10.0.6.185`
- Environment：生产只读取证；仓库基于 `origin/feat/eaagp001-ontology-skill` `fdc84d8`

## 5. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | §15 补充 | §0–§15.3 无删除；仅追加 §15.4 | `git diff` 只有插入 | 本 PR diff |
| AC-2 | 目录与权限 | 记录路径、`750 root:root`、34 文件 | 对照宿主 `ls -ld` | `logs/prod-readonly-20261204.txt` |
| AC-3 | 哈希与校验 | 清单与 `sha256sum` 一致；`sha256sum -c` 为 33 OK / 1 FAILED | 对照日志 `===SHA===` / `===CHECK===` | 同上 |
| AC-4 | 生产边界 | 无生产写、无 secret 正文 | 命令清单只有 ls/find/sha256sum | `write-back.md` |

## 6. Deliverables 与验证命令

- 代码与 Migration：无
- 文档与 ADR：`docs/ops/ap-2-execution-evidence.md` §15.4
- Demo 与报告：`write-back.md`，`logs/prod-readonly-20261204.txt`
- 验收命令：阅读 §15.4，并对照日志中的 `===SHA===` 与 `===CHECK===`

## 7. 风险、未覆盖项与回滚

- Known Risks：证据目录挂载进 `deploy-governance-1` 时为 rw。本次只执行了读命令。
- Explicitly Out of Scope：把仓库新文本写回服务器；T3/T4；改 `tenant_config`、env、gate；部署与重启。
- Evidence Limits：`cocomao` 不能进入 `750` 目录，`sudo -n` 需要口令。文件属性来自容器内 uid 0 的只读 `ls`/`find`/`sha256sum`。uid 1000 在容器里显示为 `node`，在宿主上是 `cocomao`。
- Rollback：Revert 本 PR。生产目录没有变更，不需要生产回滚。

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-12-04 | REVIEW | Grok worker | §15.4 与只读清单已写入；待 PR 合并 | `write-back.md` |
