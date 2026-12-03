# PG-PREP T-0 证据

- 采集：2026-12-04T01:13:09+08:00（结束时再次哈希，见文末）
- 主机：`EAAGP`（`10.0.6.185`），`whoami=cocomao`，`uid=1000`
- 时区：CST，`local_hm=01:13:09`，`WINDOW_VS_0900=OUTSIDE_09_HOUR`
- 原始输出：[t0-raw.txt](./t0-raw.txt)（stderr 为空）、[t0-d3-followup.txt](./t0-d3-followup.txt)、[t0-d3-followup.err](./t0-d3-followup.err)
- 采集脚本：[collect-t0.sh](./collect-t0.sh)（只打印哈希、计数、权限、时间戳；不打印 `.env.prod` 内容）

批准基线（对照值，本次结论以现场重采为准）：

`044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行。

## 1. T-0 `.env.prod`

| 项 | 现场值 |
|---|---|
| 路径 | `/opt/eaagp/deploy/.env.prod` |
| sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` |
| 与批准基线 | `SHA_MATCH=yes` |
| 行数 | 46（`LINE_MATCH=yes`） |
| 键行 / `POSTGRES_PASSWORD` / `DATABASE_URL` / `MARKET_*` | 44 / 1 / 0 / 0 |
| mode / owner | `664` / `cocomao:cocomao`（uid 1000, gid 1000） |
| size | 2869 |
| inode | 1741241 |
| mtime | `2026-12-01 09:45:21.236341971 +0800`（`mtime_ns=1796089521236341971`） |
| ctime | `2026-12-02 11:21:28.358585535 +0800`（`ctime_ns=1796181688358585535`） |
| atime | `2026-12-03 11:23:07.660299765 +0800` |
| birth | `2026-11-30 14:00:30.352910558 +0800` |
| cocomao 可读 | `COCOMAO_CAN_READ=yes` |
| 采集结束 sha256 | 同一值，`SHA_STABLE_DURING_COLLECT=yes` |

父目录：`/opt` `755 root:root`，`/opt/eaagp` `755 cocomao:cocomao`，`/opt/eaagp/deploy` `777 cocomao:cocomao`。`getfacl` 不可用。

mtime、mode、owner、大小、行数和哈希都与 2026-12-01 已记录的基线一致。ctime 晚于 mtime，落在四眼受控窗口的关窗整秒：文档记录关窗为 2026-12-02 11:21:28 CST（`four-eye-real-acceptance-evidence.md` §6，关窗后 sha 仍为 `044eb636…`、46 行、`BYTE_IDENTICAL=true`）。内容哈希、行数、mode、owner、mtime 都没有变，所以这不是一次未解释的内容或权限改写。atime 是 2026-12-03 11:23:07，只说明之后有读，不改变上述四项。

停止条件“SHA 与批准基线不一致”和“权限、owner、行数或内容出现未解释变化”：**未命中**。

## 2. cron 与 healthcheck

cocomao crontab 只有一行：

```text
0 9 * * * bash /opt/eaagp/deploy/healthcheck.sh >> /opt/eaagp/logs/health.log 2>&1 # eaagp-healthcheck
```

`/etc/cron.d` 只有 `e2scrub_all`、`.placeholder`、`sysstat`。系统 crontab 中没有 `healthcheck`。cron 守护进程是 root 的 `/usr/sbin/cron`，自 2026-11-19 起在跑。没有名为 healthcheck 的进程。

| 项 | 值 |
|---|---|
| `healthcheck.sh` sha256 | `297fb8cb7678b18b34146cca050896f5f77a08cd0a235fff299a02a18cc79ba6` |
| 与本仓库 `deploy/healthcheck.sh` | 相同 |
| mode / owner / size | `775` / `cocomao:cocomao` / 1183 |
| mtime | `2026-11-18 14:03:31.575867202 +0800` |
| `--env-file` 引用 | 1 |
| `psql` / `POSTGRES_PASSWORD` / `DATABASE_URL` 引用 | 0 |
| `health.log` | `664 cocomao:cocomao`，6293 B，mtime `2026-12-03 09:00:02.018010737 +0800` |
| 2 秒内日志是否增长 | 否 |

最近一次完整巡检是 `2026-12-03 09:00:01`，`healthz=200`，`lan_healthz=200`，`RESULT=OK`。其上一次是 `2026-12-02 09:00:01`，同样 `RESULT=OK`。脚本以 cocomao 使用 `--env-file .env.prod`；这两次成功说明 cron 身份当时能读该文件。

采集时刻是本地 01:13，不在 09:00。健康检查没有正在执行，也没有与本窗口重叠。对应停止条件：**未命中**。

## 3. OBS-2

方案 C（`root:root` `600`）**没有**处于生效状态，本窗口也不采用、不改 cron、不改权限。

当前是 `664` `cocomao:cocomao`，属主可读。方案 A（仍为 `cocomao:cocomao`，收紧到 `600`）和方案 B（`root:cocomao` `640`）都保持 cocomao 可读，因此这条每日 09:00 的 cron 在 A/B 下可以继续读 `.env.prod`。方案 C 会让这条 cron 读失败；该方案不在本窗口。

OBS-2 处置结论：观察项仍成立；权限方向维持 A/B；C 不采用；本准备窗口已经避开本地 09:00。真正轮换窗口的具体时段还没有指定，到那时仍要再确认一次不与 09:00 重叠。

## 4. OBS-1 / P17 / G-9

Human 已把 OBS-1 按技术归因关闭，并把 P17/G-9 的来源不明项关闭。现场能复核的是字节和时间，不是自然人。

| 对照 | 结果 |
|---|---|
| v2 基线副本 | `/opt/eaagp/evidence/p1-ba-kd-v2/env.prod.baseline-20261201T014504Z` |
| 该副本 sha256 | 与现行文件相同：`044eb636…e2d2` |
| `cmp -s` | `BYTE_IDENTICAL_TO_V2_BASELINE=true` |
| 副本 mtime / ctime | mtime `2026-11-30 14:00:30.353910572 +0800`；ctime `2026-12-01 09:45:04.245346192 +0800` |
| 窗口日志 | `window.start` `2026-12-01T01:45:04Z`，`baseline_sha=044eb636…`，46 行；`close.verify` `2026-12-01T01:45:35Z` 回到同一 sha、46 行、`market_count=0`；`close.BYTE_IDENTICAL=true`（`01:45:36Z`） |

现行文件 mtime `09:45:21.236 +0800` 落在这次 v2 窗口内（开始 `09:45:04`，关窗校验 `09:45:35`），并且从当时记录到本次没有再变。内容与该窗口留下的基线副本逐字节一致。这与“v2 受控窗口关窗 cp、逐字节一致”的技术归因相符。本窗口摘到的日志行写的是 `close.verify` / `close.BYTE_IDENTICAL`，没有单独再打印 `cp` 命令行；`cp` 这一步来自已批准的归因，不在本次输出里重演。

P17/G-9：来源不明项按 Human 决策关闭。T-0 的 `ENV_SHA_BEFORE` 已于本次现场重取，不是抄历史报告。

## 5. 备份与恢复证据

未新建任何备份。`/opt/eaagp/backups` 下没有 `pg-rotation-*`。带 `SHA256SUMS` 的目录只有 AP-1 的 B0 和 B1。

### 5.1 AP-1 B0

目录 `/opt/eaagp/backups/ap1-b0-20261202T045549Z`，`700` `cocomao:cocomao`，可读。

| 项 | 结果 |
|---|---|
| `sha256sum -c SHA256SUMS` | 16 项全部 OK（全库 dump、7 个 data dump、7 个 CSV、`schema_migrations.list`） |
| `SHA256SUMS` 自身 sha256 | `e6b042cd92e3c37a95e64342f1ec70a4f72b58fcf514ba3df6e074eaa7bdb669`（与 `ap-1-deploy-package.md` 记录一致） |
| `mfg_governance.pre-ap1.dump` | magic `PGDMP`，9,621,215 B，`600 cocomao:cocomao`，sha256 `362ad573f3ff6ef543bc8b90033fe1c3a65bc9abdb3bdff60aaf5f1888d3b005` |
| 目录内 `toc.txt` | 无 |

`VERIFY-B0.txt` 仍保留采集当时的句子：`R1=NOT RUN`，并写明当时只做了校验和、还没有在主机上做恢复验证。其后的 R1/R2 是操作端对同一 dump 副本做的，证据在仓库里，本次没有重跑 `pg_restore`：

- R1：`docs/ops/evidence/ap-1-candidate-20261202/r1-toc.txt`。dump sha 仍是上面的 `362ad573…`，`exit_code=0`，TOC 971 entries，982 行，168 张 public 表，关键表 8/8。
- R2：`docs/ops/evidence/ap-1-candidate-20261202/r2-restore.txt`。同一 dump sha，`R2_RESTORE_EXIT=0`，`R2_COUNTS_VERDICT=MATCH_8_OF_8`。

所以 B0 的完整性（校验和）本次通过；主机上没有 TOC 文件；R1/R2 证据在仓库档，且与本次重算的 dump sha 对得上。

### 5.2 AP-1 B1 与主机上的 R2 记录

目录 `/opt/eaagp/backups/ap1-b1-20261202T055745Z`，`700` `cocomao:cocomao`，可读。

| 项 | 结果 |
|---|---|
| `sha256sum -c SHA256SUMS` | `mfg_governance.post-ap1.dump: OK` |
| dump | magic `PGDMP`，9,686,971 B，`600`，sha256 `50109b21a52f9111586a61a9dcd5049e332820cf38658e363752e2948982bdb3` |
| `SHA256SUMS` 自身 sha256 | `9a2d8741e077a8d3b9491062613784e60fe3f462d06437e6cd36383569a21c44` |
| 目录内 `toc.txt` | 无 |

主机证据目录 `/opt/eaagp/evidence/ap-1-window/20261202T055745Z/` 可读。`b1-r2.txt` sha256 `29ca2de749df312b136a54e0e04de398245553302f228680483d7ecde2760fb1`（与 `ap-1-deployment-evidence.md` §12 一致）。其中记录 `b1_dump_sha256` 同上、`b1_magic=PGDMP`、`r2_restore_rc=0`、`r2_error_lines=0`、`r2_migrations=70`、`r2_tenant_config_rows=0`、`r2_drill_removed=yes`。`r2-restore.log` 为 0 字节（空文件 sha256 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`），warning/error 行计数为 0，与“stderr 为空”一致，恢复结论以 `b1-r2.txt` 为准。

### 5.3 D3

| 路径 | mode | owner | mtime |
|---|---|---|---|
| `/opt/eaagp/backups/d3-tenant-config` | `700` | `root:root` | `2026-12-03 11:40:06.875098889 +0800` |
| `/opt/eaagp/evidence/d3-tenant-config` | `750` | `root:root` | `2026-12-03 11:40:06.921097773 +0800` |

`find` 进入这两个目录时 `Permission denied`。同一次扫描里 `/opt/eaagp/evidence/ap-2-apply` 也是 `Permission denied`。`sudo -n ls` / `sudo -n find` 四次都是 `sudo: a password is required`。批准身份没有列出子文件，也没有做 `sha256sum -c`。目录自身大小都是 4096，不能据此判断里面有多少文件。

父目录 mtime `11:40:06 +0800` 与 AP-4 重写窗口 `D3-20261203-03`（`20261203T034000Z` = 11:40:00 +0800）同分钟。权限与已归档记录一致：备份 `root:root 700`，证据目录按 O-1 加固为 `750`。已归档、本次未能重读的路径是：

| 窗口 | 路径 | 归档指纹（不是本次重算） |
|---|---|---|
| `D3-20261203-01` | `.../20261203T032415Z-D3-20261203-01/` | dump 10,864,694 B，sha256 `12c2b0699f7ecf952bcba7b534264da5f6be501e416428b93ecbd6e99986a68a`，magic `PGDMP`，TOC 987 行 |
| `D3-20261203-02` | `.../20261203T033914Z-D3-20261203-02/` | `tenant_config.before.sql` sha256 `cefa8f6b5ad77be5146cb11292c9b57809ddf97b71748861edbedf03b8273510` |
| `D3-20261203-03` | `.../20261203T034000Z-D3-20261203-03/` | dump 10,878,806 B，sha256 `d8944090275775b825e9a9cd72d208172e06f1dc8a97f59ca57ffaba914a765c`，TOC 987；表快照 sha256 `8c226ed3ddd4cdc83b5104b87d282bf8bc5634e586a108baf044b47131610a5f` |

出处：`docs/ops/ap-2-execution-evidence.md` §4 与 §14。那些指纹是当时窗口的记录。本准备窗口没有重算它们。

因此 D3 **没有现场复核通过**。这不是一次校验和不一致，也没有看到备份损坏。AP-1 的本次 `sha256sum -c` 不因此改写。备份验证整项不能写成“已通过”。

### 5.4 其他备份目录（只做清单，未逐个 `sha256sum -c`）

`/opt/eaagp/backups` 为 `755 root:root`。除上面两项和 D3 外，清单里还有这些一级目录（完整 `find` 在 `t0-raw.txt`）：`governance.p1-ba-kd-20261130T060233Z`、`d1-3-src-20261130T051615Z`、`p1-four-eye-20261130T065842Z`、`test-helper`，以及多份 `p1-20261126-*` / `p1-20261127-*`。它们没有 `SHA256SUMS`。本窗口不把它们当成新的轮换备份。

## 6. 停止条件

| 条件 | 结果 |
|---|---|
| 完整 SHA256 或 46 行与批准基线不一致 | 未命中 |
| 权限、owner、行数或内容出现未解释变化 | 未命中。ctime 对照四眼关窗时刻，内容未变 |
| cron 无法读取 `.env.prod` | 未命中 |
| 健康检查正在运行，或与本地 09:00 冲突 | 未命中 |
| 备份及恢复验证失败 | **现场未完成（D3）**。AP-1 B0/B1 本次 `sha256sum -c` 通过。D3 目录是记录中的 `root:root` `700`/`750`，批准身份不能列目录或重算校验和，所以不能判通过；没有发现校验和不一致 |
| 双人复核不成立时补签 | 未补签。见证人复核尚未完成 |
| 超出批准范围的变更 | 未发生 |

## 7. 证据限制

OBS-1 关闭的是技术归因：v2 受控窗口关窗时的 `cp` 把 `.env.prod` 恢复成与基线逐字节一致的文件。本次只读复核支持这一归因的字节事实（`BYTE_IDENTICAL=true`，sha 与 46 行仍等于批准基线，mtime 仍在该窗口内）。

技术归因不是自然人完整审计证明。它不能证明是哪一个自然人、在哪一次会话里执行了写入，也不能代替完整审计。P17/G-9 的来源不明项按 Human 决策关闭，但这项限制保留，不升格成自然人审计结论。第 1 节对 ctime 的四眼关窗对照同样只是时间与哈希的技术对照。

## 8. 能否进入 AP-0

**不能。** 轮换仍是 PREPARED / NOT RUN。

本窗口已经完成的部分：现场 T-0 哈希与基线一致；OBS-2 维持 A/B、不采用 C；巡检此刻未运行且不在 09:00；AP-1 既有备份校验和通过，R1/R2 证据位置已核对。

进入 AP-0 之前仍然缺：

1. D3 现场完整性仍未重测。目录保持 AP-2/AP-4 之后的 `root:root` `700`/`750`，本次不能 `sha256sum -c`。要进入 AP-0，需要批准身份可读后重测，或由 Human 书面接受沿用 `ap-2-execution-evidence.md` 里的指纹、不再要求本次重算。
2. 见证人独立复核本目录全部输出。操作人未代签。
3. Human 对 AP-0 的单独批准（“可以开始轮换”）。本准备窗口不是该批准。
4. 轮换窗口的具体时段，并再次确认避开本地 09:00。
5. 方案 A 或 B 的书面选定。C 已排除，但 A 与 B 还没有二选一。
6. 轮换窗口自己的备份（runbook 的 `pg-rotation-<TS>`、`env.prod.before`、容器快照）。本窗口被禁止新建备份，所以这些仍然没有。
7. runbook §12 其余门禁：非生产全链路演练（G-6）仍 NOT RUN；密码库可取新旧值（G-8）本次未查、也不得读取口令；G-5/G-7 本次未重测。§12 里“migrations=69”是 AP-1 之前的清单，下一窗口必须重测，不能沿用。
8. 生产服务重启仍然未授权。
