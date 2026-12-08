# node.win.1 离线原因（只读）

调查时间：2026-12-05 15:26–15:40 CST（本机 `DESKTOP-FM5A8SQ`）。未重启服务，未改节点状态，未执行计划任务。

## 结论

`node.win.1` 离线是因为**生产节点进程已经不在，本机也没有会把它拉起来的任务**。治理面没有拒绝心跳或 RIT 签发。最近一次 RIT 过期，是签发停止之后的结果，不是证书校验失败。

不要用当前计划任务 `MfgDshNodeAgentResident` 恢复。它启动的是实验室节点 `node-dsh-02`，控制面是 `http://localhost:3000`，而且该任务自己也已停。

## 离线起点

只读 SQL（`cocomao@10.0.6.185`，`deploy-postgres-1`，`mfg_governance`，查询时刻 `2026-12-05 07:35:12Z`）：

| 对象 | 值 |
|---|---|
| `node.id` | `node.win.1` |
| `tenant_id` / `status` / `enrollment_status` | `tenant-a` / `registered` / `enrolled` |
| 证书 | 有指纹（未抄出） |
| `capabilities` | `knowledge.reference.v1`, `ontology.artifact.v1` |
| `node.last_seen` | **2026-12-05 05:09:48.907Z**（13:09:48 CST） |
| `runtime_instance` `dsh.win.1` | `runtime_version=0.2.2-rc.1`，行上仍是 `ready` / `accept_new_tasks=true` |
| `dsh.win.1.last_heartbeat` | **2026-12-05 05:09:48.925Z**，与 `last_seen` 同一秒 |

行上的 `ready` 是最后一次成功心跳写下的，没有被新心跳改掉。离线阈值是 `node.last_seen` 超过 300 秒。查询时已经过去约 2 小时 25 分。

同一窗口的 `runtime_audit_event`：

- 最后一次 `runtime.node.heartbeat` / `runtime.instance.heartbeat`：`2026-12-05 05:09:48Z`，`PERMIT` / `HEARTBEAT_ACCEPTED`。
- 最后一次 `runtime.identity.issue`：`2026-12-05 05:49:51.163Z`（13:49:51 CST），`PERMIT` / `RUNTIME_IDENTITY_ISSUED`。这次签发之后**没有**心跳。
- 近 48 小时这两类动作只有 `PERMIT`：心跳 13514，签发 58。没有 `DENY`。
- 健康小时恰好每小时 360 次节点心跳（10 秒一次）和 2 次签发（约 1800 秒一张）。按这个寿命，13:49 的令牌大约在 14:19 CST 过期。preflight 看到的「最近签发已过期」与此相符。
- 同一秒还有 `mkt.session.read` `DENY` / `NO_ROLE_ASSIGNMENT`。这是节点读会话时的既有授权结果，不是心跳中断的原因。

更早的不稳（机器没有重启，见下）：

- 2026-12-03 13:00Z 那一小时只有 202 次心跳，随后整夜每小时 0–4 次。
- 2026-12-04 01:00Z 起恢复到每小时约 360 次，直到 13:00Z 掉到 12 次。
- 2026-12-05 只剩零星突发，最后停在 05:09:48Z。

## 本机进程和计划任务

本机上次启动是 **2026-12-01 19:30:31**，调查时仍是这次启动。不是今天重启导致离线。

进程：

- 没有 `resident.mjs` 或 `node-agent.mjs` 在跑。监督日志里的 pid `3352`、`3668`、`31500`、`32968` 都已退出。
- `node.exe` 里能对上命令行的，是 Codex、本调查进程，以及 2026-12-04 11:06 起的 `npm test`。都不是节点代理。
- pid `35200` 是 2026-12-03 13:15 由用户 PowerShell → `cmd.exe` 拉起的 `C:\Program Files\nodejs\node.exe`，只监听本机 `62675`，没有连到 `10.0.6.185`。不是 resident。

计划任务只有一个命中：`MfgDshNodeAgentResident`。

| 项 | 值 |
|---|---|
| 状态 | Enabled，`Ready`（没有在跑） |
| 账户 / 级别 | `刘国良`，Interactive，Limited |
| 触发 | 仅登录。`StartWhenAvailable=false`，`RestartCount=0` |
| 动作 | `C:\Program Files\nodejs\node.exe "E:\work\deepseek harness\node-agent\resident.mjs"` |
| 运行时限 | `PT72H`；电源策略含「用电池则停止」（本机无电池） |
| 上次运行 | 2026-12-01 19:30:25（与开机同一分钟） |
| 上次结果 | **267014 = 0x41306**（任务被终止） |
| 任务文件 | `C:\Windows\System32\Tasks\MfgDshNodeAgentResident`，2026-10-30 创建，**2026-11-02 20:19 之后没再写过** |

没有 `MfgDshNodeAgentSystem`，也没有其他动作指向 `node-agent` 的计划任务或服务。用户和机器级环境变量 `RESIDENT_CONFIG`、`NODE_ID`、`CONTROL_PLANE` 都是空的。

72 小时时限对得上实验室日志的结尾：2026-12-01 19:30:25 启动，日志停在 **2026-12-04 19:30:37–38**。这只杀死了下面的实验室监督进程。生产心跳在那之后仍继续到 2026-12-05 05:09Z，所以 **node.win.1 不是被这条 72 小时限制直接杀掉的**。

## 两套节点不能混

`E:\work\deepseek harness\node-agent\resident.env`（2026-11-13 写入，调查时仍是这份）：

- `NODE_ID=node-dsh-02`
- `INSTANCE_ID=node-dsh-02`
- `CONTROL_PLANE=http://localhost:3000`
- `RESIDENT_LOG_DIR=E:\work\deepseek harness\.runtime\logs`

本机 `localhost:3000` 是 Docker backend 与 `wslrelay`，不是生产治理面。

监督日志每一条 `supervisor started` 都是 `node=node-dsh-02`，包括 2026-12-01 19:30 这次。状态文件 `updatedAt=2026-12-02T04:23:55.849Z` 也是 `node-dsh-02`。stdout 里没有 `node.win.1`。最后几行心跳停在 19:30:38，内容仍是 `ready`，然后文件不再增长。这是计划任务到点终止，不是 RIT 或证书错误。

生产安装不在磁盘上：

- `C:\eaagp`、`C:\eaagp\node-agent`、`C:\eaagp\secrets` 都不存在。卡 0008/0011 写的生产位置就是这里，`RESIDENT_CONFIG` 当时指向 `C:\eaagp\secrets\resident.env`。
- 在 `E:\work`、`AppData\Local`、`AppData\Roaming`、`ProgramData` 下，resident 日志只有上面这一套，最后写入是 2026-12-04 19:30。
- 因此读不到 `node.win.1` 自己的 stdout / supervisor 日志，也就不能从日志里指出是崩溃、taskkill 还是网络超时。任务计划程序操作日志这次没有返回该任务的事件。

生产侧能确定的是：进程曾经连得上（10 秒心跳、签发 PERMIT），13:49 仍能签发并打到治理面，之后没有任何心跳或签发，本机也没有对应进程。近 48 小时没有签发或心跳的 DENY，所以不是证书被拒、不是 RIT 刷新被拒、也不是登记状态被改掉。

## 根因

1. **直接原因：生产进程停了，没有人再拉。** `last_seen` 停在 2026-12-05 05:09:48Z；05:49:51Z 的签发是最后一次接触。本机进程表里没有 node-agent。
2. **为什么不会自己回来：** 唯一的计划任务指向 `E:\work` 的 `node-dsh-02` / `localhost:3000`，只在登录时触发，重启次数为 0，并且已经因为 72 小时上限停在 2026-12-04 19:30。`C:\eaagp` 和生产用的 `RESIDENT_CONFIG` 都不在。任务定义自 2026-11-02 起没有更新，对不上 2026-11-30 卡 0008 记录的 SYSTEM / 开机启动。
3. **不是这次离线的原因：** 证书缺失、enrollment 被撤销、治理面拒绝心跳、RIT 签发 DENY。令牌过期是进程停止后的后果。12 月 3 日、4 日晚间心跳变稀，机器并未重启；没有生产日志，不能把那两段收成同一种退出码。

## 恢复建议（未执行）

需要单独的节点维护授权。这一步会改生产节点进程，不能和本次只读调查绑在一起做。

1. **不要** `schtasks /Run /TN MfgDshNodeAgentResident`，也**不要**在 `E:\work\deepseek harness\node-agent` 执行 `npm run resident`。那会向本机 3000 端口以 `node-dsh-02` 注册，并且和真正的生产入口共用运行锁。
2. 先找回生产配置再启动。卡 0011 的目录是 `C:\eaagp\node-agent` 和 `C:\eaagp\secrets\resident.env`，本机已经没有。备份也写在 `C:\eaagp\backups\` 下，同样不在。需要从仍保留的备份或发布包 `eaagp-node-pkg-1.0.0-p1-24` 恢复安装，并放回 **NODE_ID=node.win.1**、生产 HTTPS、成对的 mTLS 证书和 `RUNTIME_IDENTITY_ENABLED` 的 `resident.env`。密钥不要抄进仓库或日志。
3. 启动方式按当时的托管约定，由提升权限的管理员做：一个入口，SYSTEM / 开机，或经复核的登录任务。两个入口不能同时开。应去掉或加大 `PT72H`，并允许失败后重启；否则同一条 72 小时终止会再次发生。当前这条 XML 不是那份生产定义，需要新注册或在核对内容后再改，而不是直接 Run。
4. 起来之后只做只读验收：`node.last_seen` 以约 10 秒前进，`runtime.identity.issue` 出现新的 `PERMIT`，scope 仍覆盖节点实际在用的 `qms.tool.invoke` 与 `mkt.session.read`。`dsh.win.1` 行上的 `ready` 在新心跳到来前不能当作在线。
5. C1 enforce 要等连续心跳恢复后再开。节点停着时切换，过不了「近期仍在签发」这一条。
