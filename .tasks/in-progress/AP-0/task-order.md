# Task Order AP-0：PG 口令轮换执行窗口

- 状态：**PASS。** 2026-12-04T04:02:13Z 完成轮换。11:01 的 sudo 停止仍记录在下面；执行段见 [rotation-evidence.md](./rotation-evidence.md) §8。
- 窗口：2026-12-04T03:01:11Z 起，停止确认 2026-12-04T03:03:47Z（本地 11:01–11:03 CST）
- 主机：`EAAGP` / `10.0.6.185`，SSH 身份 `cocomao`（uid 1000，组含 `docker` 与 `sudo`）
- 操作人：Grok worker（本任务）。见证人独立复核未完成，操作人未代签。
- 依据：`docs/ops/pg-password-rotation-runbook.md`；本窗口 Human 已放行 AP-0，权限方案为 **A**（`.env.prod` `600` `cocomao:cocomao`）
- 证据：[rotation-evidence.md](./rotation-evidence.md)
- 只读脚本与脱敏输出：[preflight.sh](./preflight.sh)、[preflight-raw.txt](./preflight-raw.txt)

## 1. 本窗口授权范围

| 项 | 本窗口记录 |
|---|---|
| AP-0 | Human 已单独放行，允许按 runbook 执行轮换 |
| 权限方案 | A：保留 `cocomao:cocomao`，mode 收到 `600`。不采用 B/C，不改 cron |
| 互斥 | 不改其他配置、不改 cron、不重启 postgres 以外的服务（governance 仅按 runbook 在轮换时重建）、不 DROP、不改 `schema_migrations`、不动 `tenant_config`、不执行 AC7/Enforce |
| 口令 | 明文不得进入日志、证据、聊天或命令行回显 |

## 2. 本窗口做了什么

全部经 `ssh -i ~/.ssh/eaagp_deploy -o BatchMode=yes -o StrictHostKeyChecking=accept-new cocomao@10.0.6.185`，只读：

1. 现场重取 `/opt/eaagp/deploy/.env.prod` 的 sha256、行数、权限、属主、mtime，以及键计数、口令行数、字符集与长度桶。不打印值。
2. 确认 healthz、审计查询面、四个容器状态、postgres healthy、长事务与锁等待。
3. 确认 cocomao crontab 与健康检查进程；核对 `health.log` 的 mtime，确认不与本地 09:00 重叠。
4. 记录迁移数、表数、库大小、`market_session` 行数、`pg_hba`、`pw_hash_fp`（校验子指纹，不是口令）。
5. 核对 G-5（本地 `postgres:16` 镜像、governance 内 `pg` 模块）和 G-7 重建前可观察配置（挂载、端口、网络、override 文件不存在）。不打印 env 值。
6. `sudo -n true`。失败后停止，没有创建备份目录，没有生成口令，没有改角色，没有改 `.env.prod`，没有重建容器。
7. 停止后再次核对 sha256、mode、healthz、四个容器的 RestartCount，以及 `pg-rotation-*` 仍不存在。

## 3. 本窗口没有做的事

- 未生成、未替换、未把 PostgreSQL 口令明文读回操作端；未修改 `.env.prod`。
- 未执行 `\password` 或 `ALTER ROLE`，未重建 postgres 或 governance，未改 cron，未 DROP，未改 `schema_migrations` 或 `tenant_config`。
- 未新建轮换备份。`/opt/eaagp/backups` 仍是 `root:root` `755`，其下没有 `pg-rotation-*`。
- 未执行新旧口令 TCP 探针、读写探针或回滚。回滚没有对象：口令仍是轮换前的现行口令。
- 未代见证人签字。

## 4. 11:01 结论

当时的结果：**STOP**。随后 Human 提供了备份，执行结果改为 **PASS**，见 §5。

只读核对通过：`.env.prod` sha256 为 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行，与批准基线一致；mode 仍是 `664` `cocomao:cocomao`；healthz `200`；本地 11:01，健康检查进程不存在，`health.log` mtime 为当日 `09:00:02`。现场迁移数是 70，与本次任务预期的启动迁移 `total=70` 一致。runbook §1.5 里的 69 条 / 168 表 / 约 142 MB 已经过时：现场是 70 条、169 表、182 MB、`market_session` 72 行。本窗口没有改这些数。

停止原因：`sudo -n true` 返回失败，`sudo: a password is required`。runbook §4 的轮换备份目录必须是 `root:root` `700`，父目录 `/opt/eaagp/backups` 是 `root:root` `755`，cocomao 不能在其中建目录。按任务停止条件，sudo 不可用则立即停止，不索要口令，不改用其他 root 路径继续。

因此当时 G-1/G-2/G-3 未做，Step 2–7 未进入。生产在那次停止确认时与进入窗口时相同。见证人结论不在本文。

## 5. 11:41 之后的执行

Human 备份校验通过后完成轮换。细节、三次误回滚和最终探针都在证据 §8。

| 项 | 结果 |
|---|---|
| dump sha256 | `e8b5e6dbe10225570036ce202c2db76ece27507bb5c9eed87d9d7137e4a5e928`，`sha256sum -c` OK，TOC 972 条 |
| `.env.prod` | `600` `cocomao:cocomao`，sha `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d` |
| 迁移日志 | `applied=0 skipped=70 total=70` |
| healthz | 内网 200，公网 200。governance RestartCount=0 |
| 旧口令 | TCP 认证失败。临时口令文件已删除 |
| 回滚副本 | `/home/cocomao/.ap0-rotation/env.prod.before`，`600`，sha 仍是轮换前的 `044eb636…` |

结果：**PASS**。见证人结论不在本文。
