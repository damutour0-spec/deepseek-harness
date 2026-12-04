# AP-0 轮换证据

- 结果：**STOP**（轮换未开始，生产未改）
- 操作人：Grok worker。见证人结论不在本文，操作人未代签。
- 主机：`EAAGP` `cocomao@10.0.6.185`
- 进入窗口：2026-12-04T03:01:11Z（2026-12-04 11:01:11 CST）
- 停止确认：2026-12-04T03:03:47Z
- 脚本：[preflight.sh](./preflight.sh)（只打印哈希、计数、权限、时间戳、键名计数；不打印 `.env.prod` 的值）
- 脱敏输出：[preflight-raw.txt](./preflight-raw.txt)

批准基线（对照值，结论以现场重取为准）：

`044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行。

口令明文没有进入本证据。远程只做了字符集与长度桶判断。精确字符数不写入本目录。

## 1. 时间线

| 时间 (UTC) | 步骤 | 结果 |
|---|---|---|
| 2026-12-04T03:01:11Z | Step 0 只读 preflight | 完成。见 §2–§5 |
| 2026-12-04T03:01:11Z | `sudo -n true` | **失败**。`sudo: a password is required` |
| 2026-12-04T03:01:11Z | 停止 | 未创建备份，未生成口令，未改角色，未改文件，未重建容器 |
| 2026-12-04T03:03:47Z | 停止后复核 | sha、mode、mtime、healthz、四容器 RestartCount 与进入时相同；无 `pg-rotation-*` |

## 2. `.env.prod` 与 compose（P3 / G-9）

| 项 | 进入窗口 | 停止确认 |
|---|---|---|
| 路径 | `/opt/eaagp/deploy/.env.prod` | 同左 |
| sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` | 同一值 |
| 与批准基线 | 一致 | 一致 |
| 行数 | 46 | 未再数；文件 size/mtime/sha 未变 |
| 键行 / `POSTGRES_PASSWORD` 行 / `DATABASE_URL` 键 | 44 / 1 / 无 | 未再写文件 |
| 字符集 / 长度桶 | `url_safe_only` / `>=32` | 未再读 |
| mode / owner / size | `664` `cocomao:cocomao` 2869 | 同左 |
| mtime | `2026-12-01 09:45:21.236341971 +0800` | 同左 |

`ENV_SHA_BEFORE` 取本次现场值，不是抄历史报告。mtime 仍落在已归因的 2026-12-01 v2 关窗，sha 仍是该基线。G-9 的“来源不明”项不在本窗口重新打开。方案 A **没有落地**：文件仍是 `664`，不是 `600`。

compose 未改：

| 项 | 值 |
|---|---|
| 路径 | `/opt/eaagp/deploy/docker-compose.prod.yml` |
| sha256 | `e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38` |
| mode / owner / size | `666` `cocomao:cocomao` 8895 |
| mtime | `2026-11-27 23:39:59.534207690 +0800` |
| `docker-compose.override.yml` | 不存在 |

`ENV_SHA_AFTER` 不存在。没有新口令指纹 `NEW_FP`，没有 `NEW_HASH_FP`。

## 3. 健康、巡检与容器（G-10）

| 项 | 值 |
|---|---|
| 本地时间 | 11:01:11 CST，不在 09:00 |
| crontab | `0 9 * * * bash /opt/eaagp/deploy/healthcheck.sh >> /opt/eaagp/logs/health.log 2>&1 # eaagp-healthcheck` |
| 健康检查进程 | 无 |
| `health.log` | mtime `2026-12-04 09:00:02.901852584 +0800`，6710 B。当日 09:00 巡检已经结束 |
| healthz | `200`（进入与停止确认均为 200） |
| `GET /audit/events` | `401`（非 5xx） |
| 磁盘 | 根分区 195G，可用 168G，10% |

| 容器 | 进入窗口 | 停止确认 |
|---|---|---|
| `deploy-postgres-1` | running，healthy，restarts=0，started `2026-11-24T07:55:08Z` | 同左 |
| `deploy-governance-1` | running，restarts=0，started `2026-12-04T01:49:41.637408232Z` | 同左 |
| `deploy-nats-1` | running，restarts=0 | 同左 |
| `deploy-caddy-1` | running，restarts=0 | 同左 |

cron 未改。方案 A 若在后续窗口落地，cocomao 仍可读 `.env.prod`，与这条 cron 不冲突。本窗口没有把权限改成方案 C。

## 4. 数据库基线（只读，未作为变更）

| 项 | 现场 | runbook §1.5（2026-12-01） |
|---|---|---|
| `schema_migrations` | **70** | 69 |
| 最新迁移文件 | `migration-v64-p1-tenant-config.sql` | （当时未记这条） |
| `public` 表 | **169** | 168 |
| `market_session` 行 | 72 | 72 |
| 库大小 | **182 MB** | 约 142 MB |
| sessions | 3 | 当时约 2–3 |
| `long_tx` | 0 | 0 |
| `lock_waiters` | 0 | 0 |
| 可登录角色（非 `pg_%`） | 1（`mfg`，super=t，login=t，`rolvaliduntil` 空） | 同结构 |
| `password_encryption` | `scram-sha-256` | 同 |
| 服务器版本 | PostgreSQL 16.16 | 同 |
| `pw_hash_fp`（`OLD_HASH_FP`） | `0e6fcb3506c4` | 轮换前指纹；不是口令 |

`pg_hba` 仍是 7 条：local / `127.0.0.1` / `::1` 与三条 replication 为 trust，其余 `scram-sha-256`。

本次任务要求轮换后的启动日志为 `applied=0 skipped=70 total=70`。现场迁移数已经是 70，与该预期一致，也说明 runbook 正文里的 69 不能再当停止线。本窗口没有跑启动迁移，所以没有 `applied/skipped/total` 日志。迁移数没有被本窗口改变。

## 5. 门禁

| 门禁 | 结果 |
|---|---|
| G-5 探针依赖 | **通过（依赖在，探针未跑）**。本地镜像 `postgres:16` 为 `sha256:dd2bf3ce2dc83a81674cf7f217fcfd8a5009a4b325dda5b843bfee82a06cff6f`。governance 容器内 `require("pg")` 成功。`expect` 不在 PATH。未进入 Step 4，没有改用其他方式喂 `\password`。 |
| G-7 重建前快照 | **通过（仅重建前）**。override 文件不存在。postgres 挂载为 `deploy_pgdata` → `/var/lib/postgresql/data`，以及 `/opt/eaagp/governance/db/schema.sql` → `/docker-entrypoint-initdb.d/01-schema.sql`（ro）。`PortBindings` 为空。网络模式 `deploy_default`。governance 命令为 `node scripts/migrate-and-start.mjs`。与 runbook R9 的可观察配置一致。重建后 diff **未做**。 |
| G-9 OBS-1 | **通过**。`ENV_SHA_BEFORE` 现场重取为 `044eb636…`，46 行，mtime 仍是 `2026-12-01 09:45:21 +0800`。 |
| G-10 OBS-2 | **通过（窗口不重叠）**。11:01 CST，健康检查没在跑。方案 A 未改文件，cron 未改。 |
| G-1 dump / G-2 env 备份 / G-3 容器快照落盘 | **未做**。备份目录要 root，`sudo -n` 不可用。 |
| G-4 磁盘 | 可用 168G，远大于两倍库大小。未成为停止原因。 |
| G-6 非生产演练 | runbook §8.2 仍是 NOT RUN。不是本次停止触发项；本次在更早的 sudo 条件停下。 |

postgres 容器 env 键为镜像自带项加 `POSTGRES_DB`、`POSTGRES_PASSWORD`、`POSTGRES_USER`。governance 容器 env 同时含 `DATABASE_URL` 与 `POSTGRES_PASSWORD`。只记录键名存在性，不记录值。键名全表不写入本目录。

## 6. 备份、探针、回滚

| 项 | 状态 |
|---|---|
| 备份目录 | `/opt/eaagp/backups` 为 `drwxr-xr-x` `root:root`，mtime `Dec 3 11:24`。其下没有 `pg-rotation-*` |
| dump sha256 | 无。没有创建 dump |
| TOC | 无 |
| `env.prod.before` | 无 |
| 新口令 TCP / 旧口令 `28P01` / 读验证 / 写探针 | 未执行 |
| governance 启动迁移日志 | 未执行。没有 `applied/skipped/total` 输出 |
| 回滚 | **未执行，也不需要**。角色口令与 `.env.prod` 都没有改。没有新口令需要作废，也没有 `env.prod.before` 可恢复 |

回滚就绪的含义在这里是：生产仍停在轮换前，现行口令就是原来的口令，四个容器 RestartCount 仍是 0，healthz 仍是 200。它不是“已经备好 §7 所需的旧口令备份文件”。下一次若获准继续，仍须先按 runbook §4 做成 root `700` 备份并核对 TOC，才能进入 `\password`。

## 7. 停止条件对照

| 条件 | 是否命中 |
|---|---|
| 备份失败 | 备份未开始。原因是 sudo，不是 dump 校验失败 |
| 新旧口令验证异常 | 未进入 |
| healthz 非 200 | 未命中（200） |
| 迁移计数变化 | 未命中（窗口前后都没有写库；现场基线 70） |
| 越权变更 | 未命中 |
| sudo 不可用 | **命中** |
| 与 09:00 健康检查重叠 | 未命中 |

`sudo -n` 失败后没有索要口令，没有用 docker 的 root 身份绕开该门禁去建备份或改口令。
