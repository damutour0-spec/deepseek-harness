# 节点任务卡 0006：启用 QMS MCP（P1-20 场景 B）

- taskId：`node-task-0006-qms-mcp-enable`
- 适用：测试节点（C:\eaagp）；节点包需为 p1-19 版（含 `qms-mcp.mjs`、`qms-mcp-tool-scope`、`rit.mjs`）
- 目标：开启节点 QMS MCP 注册（用 RIT），使 Agent 可用 `mcp__qms__qms_search_quality_records_1fd2ccbc2400` 调用治理面 QMS MCP。
- 前提：治理面已就绪（2026-11-27）：
  - `tool.qms.search_quality_records@1.0.1` PUBLISHED
  - ReleaseManifest TOOL Entry v1.0.1/digest、Grant `agr.mwyf5p77c73664ee1514` ACTIVE、Session `ses.1795750040057.d7941bb6` MANIFEST_READY

## 1. 配置（`C:\eaagp\secrets\resident.env`）
```powershell
$envFile = "C:\eaagp\secrets\resident.env"
Copy-Item $envFile "$envFile.bak-p1-20" -Force
$lines = Get-Content $envFile -Encoding UTF8
$set = @{
  'QMS_MCP_ENABLED'     = 'true'
  'QMS_MCP_URL'         = 'https://eaagp.lcetron.com:4433/api/v1/integrations/qms/mcp'
  'QMS_TOOL_VERSION_ID' = 'tool.qms.search_quality_records@1.0.1'
}
foreach ($k in $set.Keys) {
  if ($lines -match "^$k=") { $lines = $lines | ForEach-Object { if ($_ -match "^$k=") { "$k=$($set[$k])" } else { $_ } } }
  else { $lines += "$k=$($set[$k])" }
}
[IO.File]::WriteAllLines($envFile, $lines, (New-Object Text.UTF8Encoding($false)))
Get-Content $envFile -Encoding UTF8 | Select-String "QMS_MCP|QMS_TOOL|RIT_SCOPES"
```

## 2. 重启 resident
```powershell
cd C:\eaagp\node-agent
npm run resident:stop
Start-Sleep -Seconds 3
$env:RESIDENT_CONFIG = 'C:\eaagp\secrets\resident.env'
npm run resident
Start-Sleep -Seconds 30
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 60
```

## 3. 验证日志（期望）
- RIT 正常（`runtime identity` / `rit`，无 token 明文）
- QMS MCP 注册：`qms` server / `qms.search_quality_records` / `mcp__qms__qms_search_quality_records_1fd2ccbc2400`
- 无 `RUNTIME_LEGACY_JWT_FORBIDDEN`、无 `401`、无 `QMS_TOOL_VERSION_UNAVAILABLE`
- 若 probe 告警（例如工具版本不可见），把告警原文回传

## 4. 回传报告
```powershell
$r = @{ reportId=[guid]::NewGuid().ToString(); taskId='node-task-0006-qms-mcp-enable'; status='SUCCESS';
  startedAt=(Get-Date).ToUniversalTime().ToString('o'); finishedAt=(Get-Date).ToUniversalTime().ToString('o');
  steps=@(
    @{name='config';status='SUCCESS';detail='QMS_MCP_ENABLED/URL/TOOL_VERSION'},
    @{name='restart';status='SUCCESS';detail='resident started'},
    @{name='verify';status='SUCCESS';detail='mcp__qms__* registered'}
  );
  summary='QMS MCP enabled on node'; evidence=@{ toolVersion='tool.qms.search_quality_records@1.0.1'; url='https://eaagp.lcetron.com:4433/api/v1/integrations/qms/mcp' } } | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0006-qms-mcp-enable/report" `
  -Headers @{ 'x-node-task-token' = '<Manager 下发 token>' } -ContentType 'application/json' -Body $r
```

## 5. 回滚
```powershell
# 移除 QMS_MCP 配置并重启（不影响 RIT/心跳）
$envFile = "C:\eaagp\secrets\resident.env"
$lines = Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -notmatch '^QMS_MCP_(ENABLED|URL)=' -and $_ -notmatch '^QMS_TOOL_VERSION_ID=' }
[IO.File]::WriteAllLines($envFile, $lines, (New-Object Text.UTF8Encoding($false)))
cd C:\eaagp\node-agent; npm run resident:stop; Start-Sleep 3; npm run resident
```

## 6. 备注
- 本卡只做注册/发现；真正 `tools/call` 需要任务上下文（`x-eaagp-session-id`/`x-eaagp-task-id`），由后续任务链提供
- 不打印/回传 token、私钥；失败最多重试 2 次
