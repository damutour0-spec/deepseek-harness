# 任务卡：node.win.1 升级 1.0.0-p1-25-b1 并切换 SESSION_PENDING_ROUTE=nodes

- 窗口：2026-12-10 15:20–16:20 CST
- 执行：测试阶段 Ops Agent（node.win.1 本机，管理员 PowerShell）
- 见证：黄国庆
- 目标：完成 N1–N7，回传 `N6_START_UTC` 与证据
- 红线：私钥不出节点；不得用治理面私钥代跑；不改 `INSTANCE_ID=dsh.win.1`

## 0. 当前事实
- 节点 `node.win.1`，`package.json` 仍 `1.0.0-p1-24`（**已知差异，不是失败**）
- 任务 `MfgDshNodeAgentSystem` 可能 Running（旧进程）
- 包：`C:\eaagp\pkg-p1-25.zip` sha `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`，大小 207,318 B
- 已解包：`C:\eaagp\pkg-p1-25\node-agent\`
- 备份：`C:\eaagp\backups\node-agent-20261210-150606`、`resident.env-20261210-150606`
- `SESSION_PENDING_ROUTE` 未设置

## N1 记录时间
```powershell
(Get-Date).ToUniversalTime().ToString('o')
```

## N2 校验 zip
```powershell
(Get-FileHash C:\eaagp\pkg-p1-25.zip -Algorithm SHA256).Hash.ToLower()
(Get-Item C:\eaagp\pkg-p1-25.zip).Length
```
必须 sha `da353ff1…67ccb`、大小 207318。

## N3 确认包身份（不要用 package.json）
```powershell
Get-Content C:\eaagp\pkg-p1-25\MANIFEST.json | Select-String '"version"'
Select-String C:\eaagp\pkg-p1-25\node-agent\session-client.mjs -Pattern 'pendingRoute|nodeSessions'
```
- `MANIFEST.package.version` = `1.0.0-p1-25-b1`
- **`package.json` 仍 p1-24 是已知差异，不是失败；不要改/回退**

## N4 停旧实例
```powershell
Stop-ScheduledTask -TaskName 'MfgDshNodeAgentSystem' -ErrorAction SilentlyContinue
& 'C:\Program Files\nodejs\node.exe' C:\eaagp\node-agent\stop-resident.mjs
Start-Sleep -Seconds 5
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*eaagp*' } | Stop-Process -Force
Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem' | Select State
```

## N5 强制覆盖（关键：/IS）
```powershell
robocopy C:\eaagp\pkg-p1-25\node-agent C:\eaagp\node-agent /E /IS /XF resident.env config.env
```
- robocopy 退出码 <8
- `package.json` 仍可能是 1.0.0-p1-24，**不要以它判失败**
- 以 zip/MANIFEST/session-client 标记判身份

## N6 写配置并启动
```powershell
Select-String C:\eaagp\node-agent\resident.env -Pattern 'SESSION_PENDING_ROUTE'
Add-Content C:\eaagp\node-agent\resident.env "SESSION_PENDING_ROUTE=nodes" -Encoding UTF8
Select-String C:\eaagp\node-agent\resident.env -Pattern 'INSTANCE_ID|NODE_ID|SESSION_PENDING_ROUTE'
(Get-Date).ToUniversalTime().ToString('o')   # N6_START_UTC
Start-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
Start-Sleep -Seconds 20
```
- `SESSION_PENDING_ROUTE=nodes` 必须恰好 1 行；`INSTANCE_ID=dsh.win.1` 不变
- 文件 UTF-8 no BOM（`Add-Content -Encoding UTF8` 在 PS5.1 会带 BOM；若带 BOM，用 `[IO.File]::WriteAllText` 重写）

## N7 验收
```powershell
Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem' | Select State
Get-Content C:\eaagp\runtime\node-agent-resident-state.json -Raw
Get-Content C:\eaagp\runtime\node-agent-resident.out.log -Tail 40
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 20
```
期望：
1. 任务 Running
2. state.json 新 PID
3. 日志无 `会话清单拉取失败` / `list pending sessions failed`
4. 治理面出现 `mkt.session.node.list` PERMIT（15s 轮询）
5. mTLS/路由 200（治理面核对）

## 回传
```text
N6_START_UTC=<UTC>
zip_sha=da353ff1...
manifest_version=1.0.0-p1-25-b1
task_state=Running
state_json=<pid/child/updatedAt>
log_tail=<关键行>
errors=<无/具体>
```

## R1 回滚
```powershell
Stop-ScheduledTask -TaskName 'MfgDshNodeAgentSystem' -ErrorAction SilentlyContinue
& 'C:\Program Files\nodejs\node.exe' C:\eaagp\node-agent\stop-resident.mjs
Start-Sleep -Seconds 5
Copy-Item C:\eaagp\backups\node-agent-20261210-150606\* C:\eaagp\node-agent\ -Recurse -Force
Copy-Item C:\eaagp\backups\resident.env-20261210-150606 C:\eaagp\node-agent\resident.env -Force
Start-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
```

## 停止条件
- zip/MANIFEST 不符 → 停
- 任务启动失败/日志报错 → R1
- 16:20 未完成 → 回滚并上报
- 私钥外泄风险 → 立即停

## 证据
- 命令输出
- `C:\eaagp\evidence\b-1-node-upgrade\`
- 治理面核对由 Manager/Agent 完成
