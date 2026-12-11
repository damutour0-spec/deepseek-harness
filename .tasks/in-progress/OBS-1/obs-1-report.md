# OBS-1：`.env.prod` 于 2026-12-01T01:45:21Z 被整体重写

- 调查：只读。生产核对时间 `2026-12-03T16:16:09Z`。未写生产、未重启、未读 env 值、未读 shell history。
- 对象：`/opt/eaagp/deploy/.env.prod`（治理面 `10.0.6.185`）
- 结论置信度：**高**

## 1. 结论

2026-12-01T01:45:21Z 的“整体重写”是 **P1-BA-KD v2 受控窗口的关窗**，不是来源不明的配置写入，也不是口令轮换。

| 项 | 结论 |
|---|---|
| 窗口 | `p1-ba-kd-v2`，戳 `20261201T014504Z`。日志 `/opt/eaagp/evidence/p1-ba-kd-v2/window-20261201T014504Z.log` |
| 进程 | 该窗口脚本的 EXIT trap：`deploy/p1-ba-kd-v2-window.sh` 的 `close_window`，执行 `cp "$BACKUP" /opt/eaagp/deploy/.env.prod`（**没有** `-p`） |
| 身份 | unix 用户 `cocomao`（uid 1000）。SSH 会话 `sshd[730353]` 于 `2026-12-01T09:45:03+08` 从 `10.2.0.231` 用 ED25519 `SHA256:qKCCCSYRr2tOhcBe60420aAhdtpXXb6IfmgCY859DeI`（comment `eaagp-deploy`）登录；`window.start` 在下一秒 `01:45:04Z`。该指纹与本机 `~/.ssh/eaagp_deploy.pub` 相同。文档执行人是 Human 授权的 EAAGP 执行 Agent（`p1-ba-kd-v2-activation.md`、`post-p1-execution-evidence.md` §16） |
| 内容 | 关窗把文件从开窗态 `d70f5644…` / 48 行恢复为开窗前基线。现行文件与备份 `env.prod.baseline-20261201T014504Z` **逐字节相同**，sha `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，2869 B，46 行，44 键，`MARKET_*=0`，`POSTGRES_PASSWORD` 1 行，无 `DATABASE_URL` |
| 是否授权内 | **是。** Human 授权的 v2 窗口本来就要追加两个 `MARKET_*` 开关，再按备份整文件恢复。这次 mtime 是恢复动作打上的，不是窗口外的另一次编辑 |
| inode | 仍是 `1741241`，birth `2026-11-30 14:00:30.352910558 +0800`。`cp` 在原 inode 上截断重写，没有换成新文件 |

OBS-1 当时看成异常，是因为 `mtime == ctime`，而且 sha 与那时仅有的 4 份 `.env.prod.bak-*`（`acc01431f19e` ×2、`21082fd9df0a`、`e9b095c5235e`）都不同，复核又没有读值。那 4 份是更早的历史备份。正确对照物是窗口自己在 `01:45:04Z` 用 `cp -p` 留下的基线，sha 就是长期基线 `044eb636…`。无 `-p` 的 `cp` 会整文件写回相同字节，并把 mtime 和 ctime 都打成写入时刻，所以看起来像“整文件被换过、但又说不出哪个键变了”。

## 2. 时间线（UTC）

| 时刻 | 事件 | 对 `.env.prod` |
|---|---|---|
| 2026-11-30T06:00:30Z | 现行 inode 出生（birth）。备份上被 `cp -p` 保住的旧 mtime 是 `14:00:30.353910572 +0800`，与 birth 差约 1 ms。从出生到本次关窗，内容时间戳没有再动过 | 未在本次被替换 |
| 2026-11-30 多个受控窗口（C1 / D1-3 / listing） | 关窗多用 `cp -p`，结束态 sha `044eb636…` | 不产生新的 mtime=ctime |
| 2026-12-01T01:44:34Z | 第一次开窗失败：`/opt/eaagp/backups` 仅 root 可写，`preflight.FAIL`，拒绝开窗。对应短会话 `sshd[730010]`（09:44:34 开并关闭） | **未改** |
| 2026-12-01T01:45:03Z | `sshd[730353]` 自 `10.2.0.231` 登录 `cocomao` | — |
| 2026-12-01T01:45:04Z | `window.start`。基线 sha `044eb636…`，46 行，`MARKET_*=0`。`cp -p` 到 evidence 备份 | 备份诞生；活文件尚未改 |
| 2026-12-01T01:45:04Z | `open.append` 两行 `MARKET_LISTING_ENABLED=true`、`MARKET_GRANT_ENABLED=true` | sha 变为 `d70f5644…`，48 行 |
| 2026-12-01T01:45:19Z | 开窗重建后 health 200，容器内两开关 `true` | 开窗态 |
| 2026-12-01T01:45:20Z | 夹具探针 `probe.exit=0`。探针日志 mtime `09:45:20.899 +0800` | 仍是开窗态 |
| 2026-12-01T01:45:21Z | `window.done` 后 trap 打出 `close.start`。状态文件 mtime `09:45:21.184 +0800`，**活文件 mtime `09:45:21.236341971 +0800`** | **这次就是 OBS-1。** 无 `-p` 的 `cp` 把基线整文件写回 |
| 2026-12-01T01:45:35–36Z | `close.verify` sha 回到 `044eb636…`，46 行，`market_count=0`，`BYTE_IDENTICAL=true`，写口探针 exit 0 | 内容已恢复；mtime 停在 `.236`（compose 不改这个文件） |
| 2026-12-01T01:45:32Z（文档） | B-full、D3、四眼身份文档记录当时 governance `started=2026-12-01T01:45:32.751809914Z` | 与关窗 `compose up` 衔接。该容器已被后续部署替换，本轮 inspect 不到 |
| 2026-12-01T03:30Z 起 | B-full 只换 Console 静态资源，文档写明未改 env、未重启 governance | mtime 仍是 `.236`，与“未写文件”一致 |
| 2026-12-01T04:44:54Z | D3/PG 只读基线记下同一纳秒 `09:45:21.236341971 +0800` 和同一 sha | 只读，不是另一次写入 |
| 2026-12-01T05:38Z | runbook v0.3 把该 mtime 记为 OBS-1 | 只读 |
| 2026-12-02T02:39:18Z | 四眼开窗备份 `cp -p`。备份 ctime `10:39:18.281 +0800`，mtime 被保住为 `09:45:21.236341971` | 备份，不是 OBS-1 |
| 2026-12-02T03:21:28Z | 四眼关窗。活文件 **ctime** 变为 `11:21:28.358585535 +0800`，**mtime 仍是 `09:45:21.236341971`**。与卡面 `cp -p` 和关窗戳 `20261202T032128Z` 一致 | 授权内的又一次整文件恢复；`-p` 把 mtime 设回 OBS-1 那一纳秒。sha 不变 |
| 2026-12-02T05:59Z | AP-1 部署新镜像 `48684e185c05…`（容器 started `05:59:46Z`）。证据写明未改 env | mtime 仍是 `.236`，AP-1 没有写这个文件 |

`01:45:21Z` = `2026-12-01 09:45:21 +0800`。主机时区 `+0800`。runbook 写的 `mtime == ctime == 09:45:21 +0800` 在 05:38Z 复核时成立。今天 ctime 已经是四眼关窗的 `2026-12-02 11:21:28 +0800`，mtime 没有再动。

## 3. 为什么这是“整体重写”而内容 sha 不变

`close_window`（`deploy/p1-ba-kd-v2-window.sh`）在备份存在时执行：

```bash
cp "$BACKUP" "$DEPLOY_DIR/.env.prod"
```

没有 `-p`。GNU `cp` 覆盖已有文件时在原 inode 上截断并写完全部字节，然后把 mtime 设成现在。内容写同时更新 ctime，所以当时 `mtime == ctime`。开窗前的 `cp -p` 只作用于备份，把旧 mtime（inode 出生时刻）留在备份上；关窗这条 `cp` 不保留它。

同一脚本的开窗是 `printf ... >> .env.prod`，只追加两行，sha 变成 `d70f5644…`。那次追加的 mtime 被 17 秒后的关窗 `cp` 盖掉。OBS-1 看到的时间戳是**关窗**，不是追加。关窗后 14 秒的 `close.verify` 已经是基线 sha，且 `cmp` 为 `BYTE_IDENTICAL=true`。

本轮（2026-12-03T16:16Z）再次 `cmp`：活文件与 `env.prod.baseline-20261201T014504Z`、与四眼备份 ` .env.prod.bak-four-eye-window-20261202T023917Z` 都是 `BYTE_IDENTICAL=true`。没有键被改过。runbook 担心的“不知道改了哪个键”可以关闭：一个键都没改。

## 4. 排除的其他窗口

| 窗口 | 判定 |
|---|---|
| v2 第一次尝试 `014434Z` | 备份目录权限失败，脚本在追加之前退出。日志无 `open.append` |
| B-full（2026-12-01） | 文档声明未改 env。mtime 若被写过就不会停在 `.236` |
| D3 / PG 只读基线（04:44Z、05:38Z） | 只读。04:44Z 记录的纳秒与今天的 mtime 相同，说明它只是看见了关窗结果 |
| 四眼真实验收（2026-12-02 02:39–03:21Z） | 关窗在 OBS-1 **之后**。它更新了 ctime，并用 `cp -p` 把 mtime 留在 OBS-1 的纳秒上。内容仍是 `044eb636…`。这是另一次授权内恢复，不是 01:45Z 那次的来源 |
| AP-1 部署（2026-12-02 05:59Z） | 证据与现行 mtime 都表明未写 `.env.prod`。当时容器镜像已换成 `48684e18…`，与 env 重写无关 |
| 历史 4 份 bak | sha 前缀与 runbook 所列一致，都不是 `044eb636`。它们解释不了这次重写；这次也没有把文件恢复成它们 |

`docs/ops/ap-1-real-sso-evidence.md` 不在本仓库。AP-1 部署证据写明该窗口 A 真人 SSO = NOT RUN，且未改 env。没有一份“真人 SSO 窗口改写了 `.env.prod`”的记录可对照。

## 5. 对 PG 口令轮换的影响

**OBS-1 作为“来源不明的生产配置写入”不成立。** 技术解释已经够写成 runbook P17 / G-9 所要求的书面说明：来源是授权内的 v2 关窗，内容与开窗前基线逐字节相同，`POSTGRES_PASSWORD` 行数仍为 1，没有轮换证据。

**OBS-2 仍然成立。** 2026-12-03 复核，cocomao crontab 仍是：

```text
0 9 * * * bash /opt/eaagp/deploy/healthcheck.sh >> /opt/eaagp/logs/health.log 2>&1 # eaagp-healthcheck
```

`/opt/eaagp/deploy/healthcheck.sh` 仍是 mode 775、1183 B、sha `297fb8cb7678b18b34146cca050896f5f77a08cd0a235fff299a02a18cc79ba6`，第 13 行仍是 `docker compose ... --env-file .env.prod ps`。它不连 PostgreSQL。若轮换窗口选方案 C（`.env.prod` 改为 `root:root 600`），这个 cron 会读不到文件并静默失败。窗口若跨本地 09:00，也会和巡检重叠。OBS-1 的解释不解除 OBS-2。

本调查不代替 AP-0 执行放行。轮换仍是 `PREPARED / NOT RUN`。

## 6. 窗口放行前还要做的事

1. 把本报告登记为 OBS-1 / P17 的书面说明。G-9 里“来源不明”这一条可以据此关闭。是否还要 AP-1 负责人另行签收，按 runbook 的责任栏办；技术归因本身不再缺证据。
2. T-0 的 `ENV_SHA_BEFORE` 必须当场重取。2026-12-03T16:16Z 的实测仍是 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`（46 行、2869 B、mtime 仍为 `09:45:21.236341971 +0800`）。不要把本文的 sha 抄进窗口当基线。
3. 处理 OBS-2：避开本地 09:00，或在同一窗口改 cron（`sudo -n` 或迁到 root crontab）后再把 `.env.prod` 收成 `root:root 600`。方案 A/B（cocomao 仍可读）则不必为 cron 改权限。
4. 其余 runbook 门禁（备份、`\password`、双人、不打印口令）照旧。本调查没有生成或轮换口令。
5. 以后关窗若要避免再被读成“神秘整文件重写”，把这条 `cp` 改成 `cp -p`，或在日志里记下 `cp` 前后的 `stat` 纳秒。这是建议，本任务没有改脚本。

## 7. 无法确认的部分

1. 没有 auditd / syscall 记录把 `cp` 的 pid 钉在 `09:45:21.236341971` 那一纳秒上。归因是脚本源码、`close.start` 日志秒、mtime 纳秒、以及 14 秒后的 `BYTE_IDENTICAL` 合在一起。01:45:03 到 01:45:48 之间，下一次新的 SSH Accept 才出现，写文件的会话与 `sshd[730353]` 对齐；更早打开、尚未在摘录里关闭的会话理论上仍在，但没有任何第二条写入把 mtime 挪离这一纳秒。
2. journalctl 摘录在 40 行处截断，没有打出 `sshd[730353]` 的 session closed。窗口日志文件 mtime `09:45:36.897 +0800` 说明脚本写到了关窗结束。
3. 密钥指纹证明用的是 `eaagp-deploy` 这把部署钥，不能单独证明当时键盘前是哪一位自然人。文档把执行人记为 Human 授权的 EAAGP 执行 Agent。
4. 01:45:32Z 那个 governance 容器已经不在。现行容器是 AP-1 的，started `2026-12-02T05:59:46Z`，镜像 `sha256:48684e185c05…`。当时的 StartedAt 只存在于 contemporaneous 文档。
5. 未读取任何键值。逐字节相同已经说明没有键变化，因此没有必要读值。
6. `ap-1-real-sso-evidence.md` 缺失。不能用一份不存在的文件补充 AP-1 之后的真人 SSO 细节。就本问题而言，AP-1 没有写 `.env.prod`。

## 8. 证据

| 路径 | 内容 |
|---|---|
| `evidence/prod-readonly-2026-12-03T1616Z.txt` | 生产 stat / sha / 行数 / 键计数、窗口日志标记、bak 指纹、SSH Accept |
| `evidence/crontab-healthcheck-2026-12-03.txt` | OBS-2 cron 与 `healthcheck.sh` 指纹 |
| `evidence/doc-refs.md` | 仓内文档对照 |
| `collect-readonly.sh` | 生产只读采集脚本 |
| `task-order.md` | 本任务说明 |
