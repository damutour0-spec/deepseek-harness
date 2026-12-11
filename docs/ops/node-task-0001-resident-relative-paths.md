# node-task-0001：节点常驻进程相对路径修复（测试节点仅 C 盘）

- `taskId`：`node-task-0001-resident-relative-paths`
- 执行角色：节点机管理员（PowerShell 5.1+）
- 预计耗时：15 分钟
- 风险：低（只改非密配置 + 重启 node-agent；不改代码、不碰 ERP、不写业务数据）
- 背景：节点测试机**只有 C 盘，没有 E 盘**。`C:\eaagp\secrets\resident.env` 从旧机器备份恢复后，
  `RESIDENT_LOG_DIR` / `DSH_CWD` / `DSH_BUNDLE_ROOT` / `ARTIFACT_ROOT` 仍指向
  `E:\work\deepseek harness\...`，导致 `resident.mjs` 启动即 `ENOENT: mkdir 'E:\...'`，
  节点当前离线（D1-C 执行记录 `docs/ops/2026-11-26-d1c-node-erp-mcp-disabled.md` §4）。
- 本卡目标：把 4 个路径改为**相对路径**（相对于 `C:\eaagp\node-agent`），创建目录，
  用 `RESIDENT_CONFIG=..\secrets\resident.env` 重新拉起 `npm run resident`，并自检"已恢复且未启用 ERP MCP/gateway token"。

> 安全：本卡**不包含**任何 token。回传报告用的 `NODE_TASK_REPORT_TOKEN` 由 Manager 通过安全通道单独下发，
> 写入节点环境变量（当前 PowerShell 会话）即可，**不要**写进 `resident.env` / `config.env` / 任务卡 / 日志。

## 1. 前置条件

- [ ] 管理员或当前用户 PowerShell，能写 `C:\eaagp\secrets`、`C:\eaagp\runtime`。
- [ ] 目录存在：`C:\eaagp\node-agent`（agent 安装目录）、`C:\eaagp\secrets`、`C:\eaagp\bundles`。
- [ ] Node/npm 可用：`node -v`（≥18）、`npm -v`；DSH CLI 在 PATH 或 `resident.env` 的 `DSH_CLI` 指向真实路径。
- [ ] 控制面可达：`Invoke-WebRequest http://<control-plane>:3000/healthz`（或生产 HTTPS）返回 200。
- [ ] 已确认当前**没有** resident/node-agent 在跑（`Get-Process node`；有则先按步骤 4 停止）。
- [ ] 已拿到本卡对应的 `NODE_TASK_REPORT_TOKEN`（Manager 单独下发，仅当前会话使用）。

## 2. 诊断（只读，先采集再改）

```powershell
# step 1: 目录总览（确认只有 C 盘、无 E: 引用）
Get-ChildItem C:\eaagp | Format-Table Mode,LastWriteTime,Name
Get-ChildItem C:\eaagp\node-agent -File | Select-Object Name,Length

# step 2: 当前 resident.env（重点看 4 个路径与 RESIDENT_CONFIG 相关项）
Get-Content C:\eaagp\secrets\resident.env -Encoding UTF8
Select-String -Path C:\eaagp\secrets\resident.env -Pattern '^\s*(RESIDENT_LOG_DIR|DSH_CWD|DSH_BUNDLE_ROOT|ARTIFACT_ROOT|RESIDENT_CONFIG)\s*='

# step 3: DSH CLI 与 bundles 是否可用
where.exe dsh
Get-ChildItem C:\eaagp\bundles | Select-Object Name
Get-ChildItem C:\eaagp\bundles -Recurse -Depth 2 -Filter 'cordis.patch.yml' | Select-Object FullName

# step 4: 当前进程/任务状态（记录，不要先杀）
Get-Process node -ErrorAction SilentlyContinue | Select-Object Id,Path,StartTime
Get-ScheduledTask -TaskName 'MfgDshNodeAgentResident' -ErrorAction SilentlyContinue | Select-Object TaskName,State
Get-Content C:\eaagp\runtime\node-agent-resident-supervisor.log -Tail 30 -ErrorAction SilentlyContinue

# step 5: 预期失败证据（E 盘不存在）
Test-Path E:\
```

预期：step 5 返回 `False`；step 4 若显示失败日志，应能看到 `mkdir 'E:\work\deepseek harness\.runtime\logs'` 一类 `ENOENT`。

## 3. 修复：4 个路径改为相对路径 + 创建目录

```powershell
# step 6: 备份（不可跳过；回滚见 §6）
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item C:\eaagp\secrets\resident.env "C:\eaagp\secrets\resident.env.bak-$stamp"
Write-Host "backup = C:\eaagp\secrets\resident.env.bak-$stamp"

# step 7: 删除 4 个绝对路径行（含被 # 注释的同名行），再追加相对路径行
$path    = 'C:\eaagp\secrets\resident.env'
$content = Get-Content $path -Encoding UTF8 |
  Where-Object { $_ -notmatch '^\s*#?\s*(RESIDENT_LOG_DIR|DSH_CWD|DSH_BUNDLE_ROOT|ARTIFACT_ROOT)\s*=' }
$content += @(
  'RESIDENT_LOG_DIR=..\runtime',
  'DSH_CWD=..\node-workspace',
  'DSH_BUNDLE_ROOT=..\bundles',
  'ARTIFACT_ROOT=..\artifacts'
)
[System.IO.File]::WriteAllLines($path, $content, (New-Object System.Text.UTF8Encoding($false)))

# step 8: 确认（4 个值必须都是相对路径，不得再出现 E:\）
Select-String -Path $path -Pattern '^\s*(RESIDENT_LOG_DIR|DSH_CWD|DSH_BUNDLE_ROOT|ARTIFACT_ROOT)\s*='
if (Select-String -Path $path -Pattern 'E:\\') { throw 'resident.env 仍有 E: 绝对路径，停止并检查 step 7' }

# step 9: 创建目标目录（相对路径以 C:\eaagp\node-agent 为基准解析）
New-Item -ItemType Directory -Force -Path C:\eaagp\runtime,C:\eaagp\node-workspace,C:\eaagp\artifacts | Out-Null
Get-ChildItem C:\eaagp | Where-Object { $_.Name -in @('runtime','node-workspace','artifacts','bundles') } |
  Select-Object Mode,Name
```

相对路径解析（`resident.mjs` 用 `resolve(__dirname, ...)`，`__dirname = C:\eaagp\node-agent`）：

| 键 | 值 | 实际目录 |
| --- | --- | --- |
| `RESIDENT_LOG_DIR` | `..\runtime` | `C:\eaagp\runtime` |
| `DSH_CWD` | `..\node-workspace` | `C:\eaagp\node-workspace` |
| `DSH_BUNDLE_ROOT` | `..\bundles` | `C:\eaagp\bundles` |
| `ARTIFACT_ROOT` | `..\artifacts` | `C:\eaagp\artifacts` |

## 4. 重启常驻进程

```powershell
# step 10: 若已有 supervisor/node-agent，先优雅停止（两个入口共享运行锁，不能同时启动）
if (Test-Path C:\eaagp\node-agent\stop-resident.mjs) { node C:\eaagp\node-agent\stop-resident.mjs }
Get-Process node -ErrorAction SilentlyContinue | Select-Object Id,Path

# step 11: 在 node-agent 目录、用相对 RESIDENT_CONFIG 前台启动（保持窗口不关）
cd C:\eaagp\node-agent
$env:RESIDENT_CONFIG = '..\secrets\resident.env'
npm run resident
```

若机器由计划任务托管（`MfgDshNodeAgentResident` / `MfgDshNodeAgentSystem`），二选一：

- 保持 step 11 前台运行（首次排障推荐，日志直接可见）；
- 或设置机器级 `RESIDENT_CONFIG` 后启动任务（机器级必须用**绝对路径**）：
  ```powershell
  [Environment]::SetEnvironmentVariable('RESIDENT_CONFIG','C:\eaagp\secrets\resident.env','Machine')
  schtasks /Run /TN MfgDshNodeAgentResident
  ```
  两个入口不得同时运行；用 `Get-ScheduledTask` 确认实际任务名/状态。

## 5. 自检（预期输出）

```powershell
# step 12: 等待 20s 后看三个日志（supervisor / stdout / stderr）
Start-Sleep -Seconds 20
Get-Content C:\eaagp\runtime\node-agent-resident-supervisor.log -Tail 40 -ErrorAction SilentlyContinue
Get-Content C:\eaagp\runtime\node-agent-resident.out.log -Tail 60 -ErrorAction SilentlyContinue
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 40 -ErrorAction SilentlyContinue

# step 13: 必须"无"的标记（有输出即失败，见 §6）
Select-String -Path C:\eaagp\runtime\*.log -Pattern 'erp MCP registration','DSH gateway token ready'

# step 14: 心跳（out.log 每 HEARTBEAT_MS=15000ms 一行；最近 3 条时间递增）
Select-String -Path C:\eaagp\runtime\node-agent-resident.out.log -Pattern '心跳' | Select-Object -Last 3

# step 15: 进程与状态文件
Get-Process node -ErrorAction SilentlyContinue | Select-Object Id,StartTime,Path
Get-Content C:\eaagp\runtime\node-agent-resident-state.json -ErrorAction SilentlyContinue
```

期望：

- supervisor log 出现 `[resident] starting node-agent` / 无重启风暴；
- out.log 出现 `[node-agent] 启动完成 · 心跳 15000ms ...`，随后每 15s 出现 `[node-agent] 心跳 HH:MM:SS ...`；
- step 13 **无输出**；
- 治理侧由 Manager 核对 `node.last_seen` / runtime-instances 心跳时间已更新（本卡不要求节点持有 DB 凭证）。

## 6. 失败处理

| 现象 | 处理 |
| --- | --- |
| step 8 仍出现 `E:\` | 手工打开 `C:\eaagp\secrets\resident.env` 删除残留行后重跑 step 7～8；不要带着 E: 路径启动。 |
| `ENOENT: mkdir ...` 指向非 C: 路径 | 确认 `RESIDENT_CONFIG` 指向的是刚修改的文件（`Get-Content $env:RESIDENT_CONFIG`），且当前目录是 `C:\eaagp\node-agent`。 |
| `another resident supervisor is running` | `node C:\eaagp\node-agent\stop-resident.mjs` 后重试；检查是否有计划任务同时启动。 |
| 心跳失败（治理面不可达） | 核对 `CONTROL_PLANE` / 网络 / 证书；保留 err.log 证据，报告 `status=FAILED`。 |
| step 13 有 `erp MCP registration` / `DSH gateway token ready` | 停止 agent；按 D1-C 记录清除 `ERP_MCP_ENABLED`、`ERP_MCP_TOKEN(_FILE)`、`DSH_MCP_GATEWAY_TOKEN(_FILE)`；重跑本卡。 |
| 无法恢复 | 回滚：停止进程 → `Copy-Item C:\eaagp\secrets\resident.env.bak-<stamp> C:\eaagp\secrets\resident.env` → 报告 `status=FAILED`（不要删除证据目录）。 |

## 7. 报告回传（固定 schema）

把诊断/修复/自检结果写成 `report.json`（UTF-8 无 BOM），字段见
`docs/ops/node-task-card-template.md` §2.5。本卡最小示例：

```json
{
  "reportId": "rep-node-task-0001-20261126-01",
  "taskId": "node-task-0001-resident-relative-paths",
  "status": "SUCCESS",
  "startedAt": "2026-11-26T10:00:00.000Z",
  "finishedAt": "2026-11-26T10:12:00.000Z",
  "steps": [
    { "name": "diagnose", "status": "SUCCESS", "exitCode": 0, "outputSummary": "E: absent; resident.env had E: paths" },
    { "name": "fix-relative-paths", "status": "SUCCESS", "exitCode": 0, "outputSummary": "4 keys now ..\\runtime etc." },
    { "name": "restart-resident", "status": "SUCCESS", "exitCode": 0, "outputSummary": "npm run resident running" },
    { "name": "self-check-no-erp-or-gateway-token", "status": "SUCCESS", "exitCode": 0, "outputSummary": "no forbidden markers" },
    { "name": "heartbeat", "status": "SUCCESS", "exitCode": 0, "outputSummary": "心跳 3 lines, increasing" }
  ],
  "summary": "resident.env 相对路径修复完成，resident 恢复，无 ERP MCP/gateway token 标记。",
  "evidence": {
    "residentEnvPath": "C:\\eaagp\\secrets\\resident.env",
    "backupPath": "C:\\eaagp\\secrets\\resident.env.bak-<stamp>",
    "logDir": "C:\\eaagp\\runtime",
    "forbiddenMarkerHits": 0,
    "heartbeatLines": ["<粘贴 out.log 最近 3 行>"]
  }
}
```

回传（token 由 Manager 安全下发，只放当前会话）：

```powershell
$env:NODE_TASK_REPORT_TOKEN = '<由 Manager 安全下发>'
$taskId = 'node-task-0001-resident-relative-paths'
$base   = 'https://eaagp.lcetron.com:4433'
$body   = Get-Content .\report.json -Raw -Encoding UTF8
Invoke-RestMethod -Method Post -Uri "$base/api/v1/node-tasks/$taskId/report" `
  -Headers @{ 'x-node-task-token' = $env:NODE_TASK_REPORT_TOKEN } `
  -ContentType 'application/json; charset=utf-8' `
  -Body ([System.Text.Encoding]::UTF8.GetBytes($body))
```

期望：首次 `201` 返回 `storedPath` / `reportId` / `receivedAt`；网络重试同 `reportId` 返回 `200`（幂等，不重复落盘）。
把返回的 `storedPath` 与 `reportId` 记入报告/交接。
