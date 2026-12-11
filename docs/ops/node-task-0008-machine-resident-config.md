# 节点任务卡 0008：D-G 收尾 —— Machine 级 RESIDENT_CONFIG + 开机任务复核

- taskId：`node-task-0008-machine-resident-config`
- 适用：测试节点 `C:\eaagp`（Windows，管理员 PowerShell）
- 目标：补齐 D-G 遗留——`RESIDENT_CONFIG` 从 User 级提升为 **Machine 级**，并复核开机计划任务，使 SYSTEM/开机启动也能读到 resident 配置。
- 前置：secrets 已迁至 `C:\eaagp\secrets`（卡 0004 已完成）；`resident.env` 存在且 ACL 已收紧。

## 1. 取证（只读）
```powershell
[Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
[Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','User')
Test-Path 'C:\eaagp\secrets\resident.env'
Get-ScheduledTask -TaskName 'MfgDshNodeAgentResident' | Select-Object TaskName,State
(Get-ScheduledTask -TaskName 'MfgDshNodeAgentResident').Actions | Format-List
(Get-ScheduledTask -TaskName 'MfgDshNodeAgentResident').Triggers | Format-List
```
期望：Machine 级为空、User 级有值；任务存在；Action 指向 resident 启动脚本/`node resident.mjs`；Trigger 含 AtStartup/AtLogon。

## 2. 设置 Machine 级（需管理员）
```powershell
[Environment]::SetEnvironmentVariable('RESIDENT_CONFIG','C:\eaagp\secrets\resident.env','Machine')
[Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
```

## 3. 复核开机任务（如 Action/Trigger 缺失则修复）
```powershell
# 示例：确保任务以 SYSTEM 运行、开机触发（按现场现有任务结构核对后再改）
$t = Get-ScheduledTask -TaskName 'MfgDshNodeAgentResident'
$t.Principal | Format-List
$t.Triggers | Format-List
```
若 Trigger 无 AtStartup：`New-ScheduledTaskTrigger -AtStartup` 合并后 `Set-ScheduledTask`（改前导出 `Export-ScheduledTask` 备份 XML 到 `C:\eaagp\backups\`）。

## 4. 重启 resident 并验证
```powershell
cd C:\eaagp\node-agent
npm run resident:stop
Start-Sleep -Seconds 3
$env:RESIDENT_CONFIG = 'C:\eaagp\secrets\resident.env'
npm run resident
Start-Sleep -Seconds 30
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 40
```
期望：resident 正常启动、心跳/attestation 正常、无配置缺失错误；`RESIDENT_CONFIG` 在 Machine 级可读。

## 5. 回传报告
```powershell
$r = @{ reportId=[guid]::NewGuid().ToString(); taskId='node-task-0008-machine-resident-config'; status='SUCCESS';
  startedAt=(Get-Date).ToUniversalTime().ToString('o'); finishedAt=(Get-Date).ToUniversalTime().ToString('o');
  steps=@(
    @{name='capture';status='SUCCESS';detail='before values'},
    @{name='set-machine-env';status='SUCCESS';detail='RESIDENT_CONFIG'},
    @{name='task-audit';status='SUCCESS';detail='trigger/action checked'},
    @{name='restart-verify';status='SUCCESS';detail='resident healthy'}
  );
  summary='D-G machine-level RESIDENT_CONFIG + boot task verified';
  evidence=@{ machineValue='C:\eaagp\secrets\resident.env'; taskName='MfgDshNodeAgentResident'; backupXml='C:\eaagp\backups\...' } } | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0008-machine-resident-config/report" `
  -Headers @{ 'x-node-task-token' = '<Manager 下发 token>' } -ContentType 'application/json' -Body $r
```

## 6. 回滚
```powershell
[Environment]::SetEnvironmentVariable('RESIDENT_CONFIG',$null,'Machine')
# 若改过计划任务：用 C:\eaagp\backups\ 下的 XML 通过 Register-ScheduledTask -Xml 恢复
```

## 7. 完成后
- Manager 记录 D-G **CLOSED**；若开机任务以 SYSTEM 实测可拉起，则一并关闭“开机自启复核”。
- 更新 `docs/ops/p1-rollout-plan-d-d-to-d-j.md` 与 Task Order §16。
