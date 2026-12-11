# Task Order OBS-1：.env.prod 2026-12-01 01:45Z 整体重写归因调查（只读）

调查员（Grok）。目标：解释生产 `.env.prod` 在 2026-12-01 01:45Z（UTC 口径以证据为准）被整体重写这件事——是谁/什么进程/哪个窗口干的，是否在当时授权范围内。这是 PG 口令轮换窗口的唯一前置阻塞。

## 必读

- `docs/ops/pg-password-rotation-runbook.md` 的 OBS-1 描述（含 OBS-2 cron 冲突背景）
- `docs/ops/ap-1-deployment-evidence.md`、`ap-1-real-sso-evidence.md`、`post-p1-execution-evidence.md`、`four-eye-real-acceptance-evidence.md`（对照当时各窗口的 env 操作记录）
- `docs/ops/post-p1-open-items.md` 相关行

## 调查方式

1. 仓内证据先行：梳理 2026-11-30 ~ 2026-12-02 各窗口时间线（四眼开窗/关窗、AP-1 部署、B-full、D3/PG 只读基线等），找出哪些窗口步骤会整体重写 `.env.prod`（如基线恢复、开窗/关窗脚本、人工编辑）。注意区分「窗口内授权的重写」与「无法归因的重写」。
2. 生产只读核对（仅当认为有必要时）：可用 `ssh -i ~/.ssh/eaagp_deploy -o BatchMode=yes -o StrictHostKeyChecking=accept-new cocomao@10.0.6.185` 执行只读命令（stat/ls -l/sha256sum/docker inspect/docker logs/journalctl 只读查询、psql SELECT）。禁止任何写入、重启、编辑、历史命令读取以外的越权操作；不打印 secret 内容（env 文件只看 sha/行数/时间戳/关键变量计数）。所有生产命令与输出留证。
3. 若证据不足以下定论，明确写「无法归因」及缺口，不得编造。

## 交付

- `.tasks/in-progress/OBS-1/obs-1-report.md`：时间线、归因结论（含置信度）、是否授权内、对 PG 轮换的影响（OBS-2 cron 冲突是否仍成立）、建议（窗口放行前还需什么）。
- 同目录 task-order.md（本 spec）与证据文件（命令输出、sha、文档引用）。
- 已授权：commit/push 分支并开 PR 到 `feat/eaagp001-ontology-skill`；禁止生产写操作。
- 最终报告：归因结论 + 证据摘要 + PR 链接 + 无法确认项。

## 执行记录

- 调查日期：2026-12-03（生产只读核对 `2026-12-03T16:16:09Z`）
- 生产写操作：未执行
- 结论文件：`obs-1-report.md`
