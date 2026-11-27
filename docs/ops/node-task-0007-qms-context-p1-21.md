# 节点任务卡 0007：升级节点包 1.0.0-p1-21（QMS 会话上下文修复）

- taskId：`node-task-0007-qms-context-p1-21`
- 适用：测试节点（C:\eaagp）
- 目标：升级节点包到 **1.0.0-p1-21**，修复 QMS TaskRun 会话/任务头缺失（`SESSION_REQUIRED`）：
  - 任务级 patch 显式写 `x-eaagp-session-id` / `x-eaagp-task-id`
  - 上下文缺失时 fail-closed（不注册 QMS 工具、不发无归属请求）
- 前置：节点已启用 RIT + QMS MCP（卡 0005/0006）；`resident.env` 在 `C:\eaagp\secrets\resident.env`

## 1. 下载并校验
```powershell
$base = "https://eaagp.lcetron.com:4433/tools"
Invoke-WebRequest "$base/eaagp-node-pkg-1.0.0-p1-21.zip" -OutFile "$env:TEMP\eaagp-node-pkg-1.0.0-p1-21.zip" -UseBasicParsing
Get-FileHash "$env:TEMP\eaagp-node-pkg-1.0.0-p1-21.zip" -Algorithm SHA256
# 期望 0537316ac23e5aac2e40fc49362de9a18a2607f78e950636c1433200dcd31eda（200032 B，72 files）
```

## 2. 备份 + 停 resident
```powershell
$stamp = Get-Date -Format yyyyMMdd-HHmmss
$backup = "C:\eaagp\backups\node-p1-21-$stamp"
New-Item -ItemType Directory -Path $backup -Force | Out-Null
Copy-Item "C:\eaagp\node-agent" $backup -Recurse -Force
Copy-Item "C:\eaagp\secrets\resident.env" "$backup\resident.env" -Force
"BACKUP=$backup"

cd C:\eaagp\node-agent
npm run resident:stop
Start-Sleep -Seconds 3
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*resident.mjs*' -or $_.CommandLine -like '*node-agent.mjs*' } | Select-Object ProcessId
# 期望无输出
```

## 3. 解包并复制 payload（保留 config/resident.env）
```powershell
$tmp = "$env:TEMP\p1-21-pkg"
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive "$env:TEMP\eaagp-node-pkg-1.0.0-p1-21.zip" -DestinationPath $tmp -Force
if (Test-Path "$tmp\payload") { $payload = "$tmp\payload" } else { $payload = $tmp }

Copy-Item "$payload\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force -Exclude "config.env","resident.env"
if (Test-Path "$payload\bundles") { Copy-Item "$payload\bundles\*" "C:\eaagp\bundles\" -Recurse -Force }

Get-Item "C:\eaagp\node-agent\qms-task-context.mjs","C:\eaagp\node-agent\qms-task-patch.mjs","C:\eaagp\node-agent\node-agent.mjs" | Select-Object Name,Length
(Get-Content "C:\eaagp\node-agent\package.json" -Raw | ConvertFrom-Json).version
# 期望 version = 1.0.0-p1-21
```

## 4. 启动并验证
```powershell
cd C:\eaagp\node-agent
$env:RESIDENT_CONFIG = 'C:\eaagp\secrets\resident.env'
npm run resident
Start-Sleep -Seconds 30
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 60
```
期望：
- RIT 正常（`source=rit`）
- QMS MCP 注册正常（`tools=1`）
- 无 `QMS 上下文缺失` 的持续 WARN（任务开始前不应出现）
- 无 401 / `SESSION_REQUIRED`

## 5. 回传报告
```powershell
$r = @{ reportId=[guid]::NewGuid().ToString(); taskId='node-task-0007-qms-context-p1-21'; status='SUCCESS';
  startedAt=(Get-Date).ToUniversalTime().ToString('o'); finishedAt=(Get-Date).ToUniversalTime().ToString('o');
  steps=@(
    @{name='backup';status='SUCCESS';detail=$backup},
    @{name='stop-resident';status='SUCCESS';detail='stopped'},
    @{name='copy-payload';status='SUCCESS';detail='1.0.0-p1-21'},
    @{name='start-verify';status='SUCCESS';detail='resident started'}
  );
  summary='node package 1.0.0-p1-21 upgraded';
  evidence=@{ backupDir=$backup; version='1.0.0-p1-21'; files=@('qms-task-context.mjs','qms-task-patch.mjs') } } | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0007-qms-context-p1-21/report" `
  -Headers @{ 'x-node-task-token' = '<Manager 下发 token>' } -ContentType 'application/json' -Body $r
```

## 6. 回滚
```powershell
cd C:\eaagp\node-agent
npm run resident:stop
Copy-Item "$backup\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force
Copy-Item "$backup\resident.env" "C:\eaagp\secrets\resident.env" -Force
npm run resident
```

## 7. 后续（Manager 执行）
- 重建 TaskRun（绑 leaseId+marketSessionId）→ dispatch
- 验收：`tool_invocations.tool_version_id=tool.qms.search_quality_records@1.0.1`、`qms.tool.invoke` PERMIT、QMS 3 条真实记录、审计
