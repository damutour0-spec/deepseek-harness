# 节点任务卡 0004：Secrets 迁移（D-G）到 `C:\eaagp\secrets` + ACL 收紧

- taskId：`node-task-0004-secrets-migration`
- 适用：测试节点（C:\eaagp）
- 目标：把 `config.env` / `resident.env` 中的密钥与 token 文件从 DSH 可读的 `node-agent` 目录迁移到 `C:\eaagp\secrets`，icacls 收紧，并让 resident 从 secrets 读取（`RESIDENT_CONFIG`）。
- 风险：会短暂停止/重启 resident；脚本 dry-run 默认，先预览再执行；有备份与回滚。
- 权限：**-Apply（含 ACL）需要管理员 PowerShell**；普通窗口只能 dry-run。

## 1. 下载并校验
```powershell
$base = "https://eaagp.lcetron.com:4433/tools"
Invoke-WebRequest "$base/migrate-node-secrets.ps1" -OutFile "$env:TEMP\migrate-node-secrets.ps1" -UseBasicParsing
Get-FileHash "$env:TEMP\migrate-node-secrets.ps1" -Algorithm SHA256
# 期望 d7fb81672d24e804d0a3664f4da7330a49e4e3aec26165cd1fa22e2951c9820a
```

## 2. 停 resident（脚本会拒绝在运行中 Apply）
```powershell
cd C:\eaagp\node-agent
npm run resident:stop
Start-Sleep -Seconds 3
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*resident.mjs*' -or $_.CommandLine -like '*node-agent.mjs*' } | Select-Object ProcessId, CommandLine
# 期望：无输出（已停）
```

## 3. 预览（只打印计划，不改文件）
```powershell
cd C:\eaagp\node-agent
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\migrate-node-secrets.ps1" `
  -NodeAgentDir . -SecretsDir ..\secrets -SkipProcessCheck
```
期望计划含：创建 `C:\eaagp\secrets`、icacls 收紧、resident.env 生成、config.env 去密、token 文件移动、备份目录。

## 4. 执行（管理员 PowerShell）
```powershell
cd C:\eaagp\node-agent
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\migrate-node-secrets.ps1" `
  -NodeAgentDir . -SecretsDir ..\secrets -Apply -SetMachineEnv -SkipProcessCheck
```
说明：
- `-SetMachineEnv` 设置机器级 `RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`（需管理员）
- 脚本会备份到 `C:\eaagp\secrets\.migration-backup\<stamp>` 并写 `migration.json`
- 若失败：**不要反复重试**，保留输出与备份

## 5. 启动（新开 PowerShell 使机器级 env 生效）
```powershell
cd C:\eaagp\node-agent
npm run resident
Start-Sleep -Seconds 25
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 30
```

## 6. 验证
```powershell
# a) secrets 目录（应只有管理员/System/节点账号可读；含 resident.env 等）
Get-ChildItem C:\eaagp\secrets -Force | Select-Object Name,Length,LastWriteTime
(Get-Acl C:\eaagp\secrets).Access | Select-Object IdentityReference,FileSystemRights

# b) node-agent 目录不应再含密钥/token
Get-ChildItem C:\eaagp\node-agent -Filter *.jwt -ErrorAction SilentlyContinue
Get-Content C:\eaagp\node-agent\config.env -Encoding UTF8 | Select-String "API_KEY|TOKEN|SECRET" 
# 期望：无明文密钥/token（可留引用键/注释）

# c) resident + 心跳 + attestation（Manager 从治理面确认）
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*resident.mjs*' } | Select-Object ProcessId
```

## 7. 回传报告
```powershell
$r = @{ reportId=[guid]::NewGuid().ToString(); taskId='node-task-0004-secrets-migration'; status='SUCCESS';
  startedAt=(Get-Date).ToUniversalTime().ToString('o'); finishedAt=(Get-Date).ToUniversalTime().ToString('o');
  steps=@(
    @{name='stop-resident';status='SUCCESS';detail='stopped'},
    @{name='migrate-secrets';status='SUCCESS';detail='apply + setmachineenv'},
    @{name='restart';status='SUCCESS';detail='resident started'},
    @{name='verify';status='SUCCESS';detail='heartbeat/attestation ok'}
  );
  summary='secrets migration completed';
  evidence=@{ secretsDir='C:\eaagp\secrets'; migrationJson='C:\eaagp\secrets\.migration-backup\<stamp>\migration.json'; note='no secrets in payload' } } | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0004-secrets-migration/report" `
  -Headers @{ 'x-node-task-token' = '<Manager 下发 token>' } -ContentType 'application/json' -Body $r
```

## 8. 失败处理 / 回滚
```powershell
# 回滚（按打印的 backupId；会还原 config/resident/token 文件）
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\migrate-node-secrets.ps1" -Rollback -BackupId <stamp>
# 然后重启 resident（同第 5 步）
```
- 若 resident 启动失败：先看 `C:\eaagp\runtime\node-agent-resident.err.log`，再回滚；不要反复 Apply。
- 若仅 ACL 失败：可用 `-SkipAcl` 先完成文件迁移，ACL 由管理员单独修（记录偏差）。

## 9. 红线
- 不打印/回传 token、API Key、私钥内容；只回传文件路径与状态
- 不在 resident 运行时 -Apply；不覆盖 `.migration-backup`；最多重试 2 次
- 执行完成必须产出报告（本地上传或告知 Manager 状态）
