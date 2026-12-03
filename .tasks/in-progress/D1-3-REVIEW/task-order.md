# Task Order

## 1. 基本信息

- Task ID：D1-3-REVIEW
- Title：D1-3 生产评审准备核对（只读 + 报告）
- Status：IN_PROGRESS
- Priority：生产启用前的 Human 决策输入
- Requirement IDs：D1-3-PROD
- Background：D1-3（知识相关性阈值 + 证据不足拒答）需要生产启用评审准备。gate 仍 off，Human 2026-11-30 暂不批准生产启用。
- Objective：只读核对缺口、阈值、部署耦合与 Human 决策点，写入 readiness report。不改生产代码，不碰生产环境。
- Human Approver / Approval Date：生产启用仍未批准（2026-11-30 决策保持）
- Manager / Integration Owner：协调者（Orca session `290fab1c-5063-49e0-8c6f-e7450e72e484`）
- Developer / Execution Platform：Grok，worker `orca_session_id:4d59676c-a122-4c91-9daa-622acbc39b8d`，task `task_61def1036abf`
- Base Commit / Branch / Worktree：报告提交基于 `origin/feat/eaagp001-ontology-skill`；分析对象含 `92f05d7` 与 `feat/c1-clean-candidate`

## 2. Demo Scenario

- 用户与前置条件：不适用。本任务无 UI、无生产操作。
- 演示步骤：阅读报告 §核心结论、§4 决策点。
- 预期可见结果：一份 readiness report 与本 task order。
- 需要证明的权限、持久化或运行事实：无新的生产事实。生产状态沿用既有证据并标明未复测。
- UI / Demo / 文档参考：`readiness-report.md`

## 3. Task Checklist

- [x] 完整业务切片：不适用（只读报告）
- [x] UI（不适用时说明）：不适用
- [x] API / Service：不改
- [x] DB / Migration：不改
- [x] 权限 / 安全 / 审计：只记录 SEC 缺口，不签署、不探测生产
- [x] 联调 / 运行时：NOT RUN，报告已标明
- [x] 自动化测试：本任务不重跑；沿用历史结果并标明
- [x] 文档 / Demo：`.tasks/in-progress/D1-3-REVIEW/readiness-report.md` 与本文件

## 4. 技术边界

- 主责目录：`.tasks/in-progress/D1-3-REVIEW/`
- 禁止修改目录：生产代码、`governance/`、`console/`、`docs/ops/`、`.env.prod`、生产主机
- 允许变化的 API / Schema / 事件 / Artifact / 权限：仅新增上述两个 Markdown
- 必须先更新的 ADR / 契约：无
- Dependencies / 外部条件：仓库内 ops 文档与 git 对象；不依赖生产登录
- Environment：本地只读 git

## 5. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | 缺口分类 | 报告按范围/阈值/样本校准/监控告警/回滚演练/SEC/Human 授权列出缺口 | 读 readiness-report.md §1 | 该表 |
| AC-2 | 阈值 | 说明 `0.35` 不可全局的证据，以及 tenant-a 与其他租户的建议 | 读 §2 | 分数与 22.2% / 6/6 |
| AC-3 | 部署耦合 | 说明 D1-3-OBS 不在生产镜像与 C1 候选内，以及同文件重叠 | 读 §3；可用附录命令复现 | git 祖先与 grep |
| AC-4 | 决策点 | 每项有建议选项 | 读 §4 | H1–H14 |
| AC-5 | 证据边界 | NOT RUN 与未复测生产被标明 | 读 §5 | NOT RUN 表 |

## 6. Deliverables 与验证命令

- 代码与 Migration：无
- 文档与 ADR：不改 `docs/`
- Demo 与报告：`.tasks/in-progress/D1-3-REVIEW/readiness-report.md`、`.tasks/in-progress/D1-3-REVIEW/task-order.md`
- 验收命令：阅读报告；附录中的 git 命令可复跑

## 7. 风险、未覆盖项与回滚

- Known Risks：在 `92f05d7` 镜像上只改 env 会打开阈值过滤，但非法 `MIN_SCORE` 不可观测。报告建议不要这样做。
- Explicitly Out of Scope：生产变更、镜像构建、把 OBS 合并进 C1、重跑测试、重算 29 条。
- Evidence Limits：见 readiness-report.md §5。
- Rollback：本任务只新增文档。回滚 = revert 该提交。无 schema、无 env。

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-12-03 | IN_PROGRESS | Grok（D1-3-REVIEW worker） | 只读核对完成，报告已写。生产启用仍待 Human | `readiness-report.md` |

---

## 附录：本 spec 全文

# Task Order D1-3-REVIEW：D1-3 生产评审准备核对（只读 + 报告）

你是本任务的分析师（Grok）。D1-3（知识相关性阈值 + 证据不足拒答）的生产启用评审准备。**只读分析与文档产出，不改生产代码、不碰生产环境。**

## 必读（worktree 内）

- `docs/ops/d1-3-production-review-package.md`（29 条扩展：0.35 全局误拒答 22.2%、无关 6/6；配置矩阵/Agent 契约/ACL/NO_EVIDENCE/监控回滚）
- `docs/ops/d1-3-production-readiness.md`（监控/告警/消费方拒答终止守卫，gate off）
- `docs/ops/d1-3-observability.md`
- `docs/ops/post-p1-open-items.md` 的 D1-3-PROD 行
- 生产事实（交接+preflight 已核）：gate off、`KNOWLEDGE_RELEVANCE_*` 在 .env.prod 0 行、tenant-a 已校准、D1-3-OBS 代码不在 AP-1 干净候选内、未部署。

## 交付

`.tasks/in-progress/D1-3-REVIEW/readiness-report.md`，回答：

1. 生产启用还缺什么（按 范围/阈值/样本校准/监控告警/回滚演练/SEC/Human 授权 分类）；
2. 阈值建议：0.35 不可全局的证据是什么，tenant-a 校准结果能否支撑 tenant-a 局部启用，其他租户怎么办；
3. 部署耦合：D1-3-OBS 不在当前生产镜像内，启用需要的镜像/代码范围与 C1 候选（92f05d7+G1-B/G1-OL）的关系，是否有冲突；
4. 给 Human 的决策点清单（每项给建议选项）；
5. NOT RUN/证据边界如实标注。

同步写 task-order.md（本 spec 全文）。

## 边界与授权

- 只读 + 上述 .tasks 目录新增；已授权 commit/push 分支并开 PR 到 `feat/eaagp001-ontology-skill`；禁止生产操作；
- 最终报告：核心结论摘要 + PR 链接 + 决策点清单。
