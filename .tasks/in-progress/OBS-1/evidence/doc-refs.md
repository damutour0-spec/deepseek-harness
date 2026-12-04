# OBS-1 文档引用

本调查对照的仓内文件。`docs/ops/ap-1-real-sso-evidence.md` 在本仓库中不存在（全库文件名检索无匹配）。AP-1 对 `.env.prod` 的声明以 `ap-1-deployment-evidence.md` 为准。

| 文档 | 与本次重写的关系 |
|---|---|
| `docs/ops/pg-password-rotation-runbook.md` §1.5 | OBS-1 原始发现：`mtime=ctime=2026-12-01T01:45:21Z`，sha 前 12 位 `044eb6363c05`，与当时 4 份 `.env.prod.bak-*` 都不同；未读值，故当时不能判断哪个键变了。OBS-2：cocomao 每日 09:00 巡检 cron。 |
| `docs/ops/post-p1-open-items.md` §4.2 PG-PWD | 把 OBS-1 列为 PG 轮换开窗前必须解释的项。 |
| `docs/ops/2026-12-01-d3-pg-readonly-baseline.md` §3.4 | `2026-12-01T04:44:54Z` 只读记录 `ENV_STAT=...\|2026-12-01 09:45:21.236341971 +0800`，sha `044eb636…`，46 行口径下 `MARKET_LINE_COUNT=0`。本轮生产 `mtime` 纳秒与该记录相同。该文把 `docker inspect` 容器 `.Created` 写成了镜像构建时间（`IMAGE_CREATED=2026-12-01T01:45:22Z`）；窗口脚本没有 `--build`。 |
| `deploy/p1-ba-kd-v2-window.sh` | 开窗 `printf` 追加两行；关窗 `cp "$BACKUP" .env.prod`（无 `-p`）。这是整文件重写、且把 mtime 打成“现在”的代码路径。较早窗口脚本（如 `deploy/p1-http-runtime-resolve-window.sh`）关窗用 `cp -p`。 |
| `docs/ops/p1-ba-kd-v2-activation.md` | 窗口 2026-12-01 01:42–01:52Z。Human 授权 EAAGP 执行 Agent 做 v2 Release + tenant-a 受控激活，不构成生产准入。关窗声称恢复 `044eb636…` 且 `BYTE_IDENTICAL=true`。 |
| `docs/ops/post-p1-execution-evidence.md` §16 | 同一窗口的执行人与 sha 账本。 |
| `docs/ops/b-full-console-four-eye.md` | 2026-12-01 B-full 只部署 Console 静态资源；记录 governance `started=2026-12-01T01:45:32Z` 且 `.env.prod` 未改。 |
| `docs/ops/four-eye-real-acceptance-evidence.md` §6 | 2026-12-02 窗口 `20261202T023917Z` 开、`20261202T032128Z` 关。关窗后 sha 仍 `044eb636…`。卡面关窗命令是 `cp -p`（`four-eye-real-acceptance-card.md` §4.3）。 |
| `docs/ops/ap-1-deployment-evidence.md` | 2026-12-02 05:59–06:03Z 部署。明确未改 `.env.prod`；部署前 sha 已是 `044eb636…`。A 真人 SSO = NOT RUN。 |
| `docs/ops/ap-1-deploy-package.md` / `ap-1-scope-analysis.md` | 部署包要求本窗口保持 `044eb636…`，不写 gate。 |
| `deploy/healthcheck.sh` | 第 13 行 `docker compose ... --env-file .env.prod ps`。不连 PG、不打印口令。 |
