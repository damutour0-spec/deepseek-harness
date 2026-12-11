# 节点任务卡 0005：P1-19 节点包升级（RIT 接入）+ 节点 RIT 配置

- taskId：`node-task-0005-rit-node-package`
- 适用：测试节点（C:\eaagp）
- 目标：升级节点包（含 `rit.mjs`、`qms-mcp.mjs`、`qms-mcp-tool-scope`、permission-pep QMS 基线），开启节点 RIT；验证心跳带 RIT、QMS/ERP MCP 使用 RIT。
- 前提：D-G 后 `resident.env` 在 `C:\eaagp\secrets\resident.env`，`RESIDENT_CONFIG` 已指向该文件（User 或 Machine 级均可）。
- 本卡**不**执行 QMS tools/call（Tool v1.0.1 尚未 freeze）；只验证 RIT 与注册探测。

## 1. 下载（服务器静态）
```powershell
$base = "https://eaagp.lcetron.com:4433/tools"
Invoke-WebRequest "$base/eaagp-node-pkg-p1-19.zip" -OutFile "$env:TEMP\eaagp-node-pkg-p1-19.zip" -UseBasicParsing
Get-FileHash "$env:TEMP\eaagp-node-pkg-p1-19.zip" -Algorithm SHA256
# 期望 8a67c428b82037b99c57072fd075cb141d1390962c8386756f289664416de549（193586 B）
```

## 2. 备份 + 停 resident
```powershell
$stamp = Get-Date -Format yyyyMMdd-HHmmss
$backup = "C:\eaagp\backups\node-p1-19-$stamp"
New-Item -ItemType Directory -Path $backup -Force | Out-Null
Copy-Item "C:\eaagp\node-agent" $backup -Recurse -Force
Copy-Item "C:\eaagp\secrets\resident.env" "$backup\resident.env" -Force
Copy-Item "C:\eaagp\secrets" "$backup\secrets" -Recurse -Force
"BACKUP=$backup"

cd C:\eaagp\node-agent
npm run resident:stop
Start-Sleep -Seconds 3
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*resident.mjs*' -or $_.CommandLine -like '*node-agent.mjs*' } | Select-Object ProcessId
# 期望无输出
```

## 3. 解包并复制 payload（保留既有 config/secrets，不覆盖 resident.env）
```powershell
$tmp = "$env:TEMP\p1-19-pkg"
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive "$env:TEMP\eaagp-node-pkg-p1-19.zip" -DestinationPath $tmp -Force
Get-ChildItem $tmp | Select-Object Name
# 包结构：payload/（node-agent + bundles）
if (Test-Path "$tmp\payload") { $payload = "$tmp\payload" } else { $payload = "$tmp" }

# 复制 node-agent 与 bundles（覆盖代码；不覆盖 config.env / resident.env）
Copy-Item "$payload\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force -Exclude "config.env","resident.env"
if (Test-Path "$payload\bundles") { Copy-Item "$payload\bundles\*" "C:\eaagp\bundles\" -Recurse -Force }
# 确认关键新文件
Get-Item "C:\eaagp\node-agent\rit.mjs","C:\eaagp\node-agent\qms-mcp.mjs" | Select-Object Name,Length
Get-ChildItem "C:\eaagp\bundles\qms-mcp-tool-scope" -ErrorAction SilentlyContinue | Select-Object Name
```

## 4. 在 `C:\eaagp\secrets\resident.env` 增加 RIT 配置
```powershell
$envFile = "C:\eaagp\secrets\resident.env"
Copy-Item $envFile "$envFile.bak-p1-19" -Force
$lines = Get-Content $envFile -Encoding UTF8
$set = @{
  'RUNTIME_IDENTITY_ENABLED' = 'true'
  'RIT_SCOPES'               = 'qms.tool.invoke,mkt.session.read'   # ERP MCP 已按 D1-C 禁用
  'RIT_TTL_SECONDS'          = '1800'                                # ≥ 单任务最长时长（≤3600）
  'RIT_REFRESH_BEFORE_SECONDS' = '60'
}
foreach ($k in $set.Keys) {
  if ($lines -match "^$k=") { $lines = $lines | ForEach-Object { if ($_ -match "^$k=") { "$k=$($set[$k])" } else { $_ } } }
  else { $lines += "$k=$($set[$k])" }
}
[IO.File]::WriteAllLines($envFile, $lines, (New-Object Text.UTF8Encoding($false)))
Get-Content $envFile -Encoding UTF8 | Select-String "RUNTIME_IDENTITY|RIT_"
```

## 5. 启动并验证
```powershell
cd C:\eaagp\node-agent
$env:RESIDENT_CONFIG = 'C:\eaagp\secrets\resident.env'
npm run resident
Start-Sleep -Seconds 30
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 60
```
期望：
- 日志含 RIT 获取/续期成功（如 `rit`/`runtime identity` 字样，`source=rit`），**无 token 明文**
- 心跳正常（治理面 `node.last_seen` 更新）
- QMS MCP 注册：有 `mcp__qms__...` 行或 probe 告警（Tool 版本未 freeze 时告警可接受）
- 无 `RUNTIME_LEGACY_JWT_FORBIDDEN` / 401

## 6. 回传报告
```powershell
$r = @{ reportId=[guid]::NewGuid().ToString(); taskId='node-task-0005-rit-node-package'; status='SUCCESS';
  startedAt=(Get-Date).ToUniversalTime().ToString('o'); finishedAt=(Get-Date).ToUniversalTime().ToString('o');
  steps=@(
    @{name='backup';status='SUCCESS';detail=$backup},
    @{name='stop-resident';status='SUCCESS';detail='stopped'},
    @{name='copy-payload';status='SUCCESS';detail='rit.mjs+qms-mcp.mjs+bundles'},
    @{name='rit-config';status='SUCCESS';detail='RUNTIME_IDENTITY_ENABLED/RIT_SCOPES'},
    @{name='start-verify';status='SUCCESS';detail='heartbeat+rit'}
  );
  summary='node package p1-19 upgraded; RIT enabled';
  evidence=@{ backupDir=$backup; nodeAgentFiles=@('rit.mjs','qms-mcp.mjs'); ritScopes='qms.tool.invoke,mkt.session.read'; logTail='<see report note>' } } | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0005-rit-node-package/report" `
  -Headers @{ 'x-node-task-token' = '<Manager 下发 token>' } -ContentType 'application/json' -Body $r
```

## 7. 回滚
```powershell
cd C:\eaagp\node-agent
npm run resident:stop
# 还原代码与环境
Copy-Item "$backup\node-agent\*" "C:\eaagp\node-agent\" -Recurse -Force
Copy-Item "$backup\resident.env" "C:\eaagp\secrets\resident.env" -Force
npm run resident
```
- 若仅 RIT 失败：把 `RUNTIME_IDENTITY_ENABLED=false` 并重启（回退 legacy），保留新包（不影响既有心跳）

## 8. 红线
- 不打印/回传 token、私钥、证书内容
- 不删除备份；不覆盖 `secrets` 目录内容
- 失败最多重试 2 次；持续失败回传日志 tail + 停止
