# Task Order PG-PREP：PG 口令轮换准备窗口（不轮换）

- 状态：**T-0 只读采集完成；未达到可进入 AP-0；轮换仍 PREPARED / NOT RUN**
- 采集时间：2026-12-04T01:13:09+08:00（2026-12-03T17:13:09Z）
- 主机：`EAAGP` / `10.0.6.185`，SSH 身份 `cocomao`（uid 1000）
- 操作人：Grok worker（本任务）。见证人独立复核未完成，操作人未代签。
- 测量报告：[t0-evidence.md](./t0-evidence.md)
- 原始输出：[t0-raw.txt](./t0-raw.txt)、[t0-d3-followup.txt](./t0-d3-followup.txt)、[collect-t0.sh](./collect-t0.sh)

## 1. Human 决策（本窗口记录，不扩大）

| 项 | 决策 |
|---|---|
| OBS-1 | 技术归因关闭：v2 受控窗口关窗 `cp`，与基线逐字节一致。现场复核见证据 §4。 |
| P17 / G-9 | “来源不明”项关闭。 |
| 证据限制 | 保留：技术归因不是自然人完整审计证明。见证据 §7。 |
| OBS-2 | 仍成立。优先方案 A/B（保持 `cocomao` 可读 `.env.prod`）。不采用方案 C（`root:root` `600`）。 |
| 窗口 | 安排在本地 09:00 之外，并确认健康检查没有正在执行。 |
| 轮换 | 仍 PREPARED / NOT RUN。需 AP-0、全部门禁、独立双人复核、Human 单独批准。生产服务重启未授权。 |

## 2. 本窗口做了什么

全部经 `ssh -i ~/.ssh/eaagp_deploy -o BatchMode=yes -o StrictHostKeyChecking=accept-new cocomao@10.0.6.185`，只读：

1. 现场重采 `/opt/eaagp/deploy/.env.prod` 的 SHA256，不沿用历史报告里的旧值做本次结论。
2. 记录纳秒 mtime/ctime、行数、权限、owner，以及键计数（不打印值）。
3. 记录 cocomao crontab、`healthcheck.sh` 的 sha/mode，以及采集时是否正在执行。
4. 确认当前权限下 cocomao 可读，方案 C 未生效、本窗口不采用。
5. 核对既有备份的可读性与 `sha256sum -c`；确认 R1/R2 证据在档位置。不新建备份。
6. 把上述输出写入本目录。

## 3. 本窗口没有做的事

- 未生成、未替换、未读取 PostgreSQL 口令明文；未修改 `.env.prod`。
- 未执行口令轮换，未重启生产服务，未改 cron，未 `docker image prune`，未做数据库清理、`DROP` 或改 `schema_migrations`。
- 未新建备份。`sudo -n` 仅尝试列出 root 属主的 D3 目录，因需要口令而失败，未改权限。
- 未代见证人签字。

## 4. 结论

准备窗口**没有**达到“可进入 AP-0”。

T-0 的口令文件基线、权限属主、巡检身份和 AP-1 校验和是齐的：现场 SHA256 与批准基线一致（46 行），采集前后哈希不变；文件仍是 `664` `cocomao:cocomao`，cocomao 可读；本地时间 01:13 CST，健康检查进程不存在，日志没有增长。AP-1 B0/B1 的 `sha256sum -c` 全部 OK。

不能进入 AP-0 的直接原因：

1. `/opt/eaagp/backups/d3-tenant-config`（`700` `root:root`）和 `/opt/eaagp/evidence/d3-tenant-config`（`750` `root:root`）对批准身份不可列。`sudo -n` 要求口令。D3 的文件清单、`sha256sum -c` 和 TOC 都没有做成。备份验证因此不能整项判通过。
2. 见证人尚未独立复核。操作人不补签。
3. AP-0、轮换窗口时段、方案 A 与 B 的最终书面选择、轮换专用备份和全部门禁仍缺。本窗口不授予这些。

轮换维持 **PREPARED / NOT RUN**。
