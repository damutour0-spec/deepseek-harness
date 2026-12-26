# 节点任务卡 0008：D-G 收尾 —— Machine 级 RESIDENT_CONFIG + 开机任务复核

- taskId：`node-task-0008-machine-resident-config`
- 适用：测试节点 `C:\eaagp`（Windows，管理员 PowerShell）
- 目标：补齐 D-G 遗留——`RESIDENT_CONFIG` 从 User 级提升为 **Machine 级**，并复核开机计划任务，使 SYSTEM/开机启动也能读到 resident 配置。
- 前置：secrets 已迁至 `C:\eaagp\secrets`（卡 0004 已完成）；`resident.env` 存在且 ACL 已收紧。

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变本卡 2026-11 历史记录）**：S0-2 根因追溯到本卡 11-30 将 `MfgDshNodeAgentResident` 改为 SYSTEM+Logon/Boot 且未清理默认 72h/电池策略，叠加 12-07 恢复卡另注册 `MfgDshNodeAgentSystem`，导致双 SYSTEM 任务共存（MATCH_COUNT=2）；72h 到期终止未恢复（S0-1）。**Owner 2026-12-26 定案**：唯一规范任务保留 **`MfgDshNodeAgentSystem`**（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；Owner 2A-2 独立节点维护窗口先导出备份 XML 再**禁用（不删除）`MfgDshNodeAgentResident`**，**不新增 Logon 触发**；P0 显式过滤 Disabled 遗留任务并记录；PR #183 `deploy/node/install-resident-task.cmd` 为遗留 tombstone（拒绝注册/运行），`deploy/node/install-system-task.cmd` 按导出 XML 注册且需显式 `/INSTALL`（RECONSTRUCTED/PENDING A/C REVIEW）；均**未执行**。S0-4 配置收敛（`SESSION_PROTOCOL_ENABLED=true`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE` 绝对路径、受限 `session-trusted-public-keys.json`、卫生项）在Owner 2A-2 独立节点维护窗口执行，**升级窗口维持零配置变更**；当前阶段 1 零节点/零生产写入、全部 NOT RUN。
>
> **2026-12-26 当前候选值补充（WO 收口复核进行中；后续新 commit 待 B 同步）**：PR #183 当前候选 head（WO 收口复核进行中；后续新 commit 待 B 同步） `1bb8baeab1eeddbe7a6b7f8ab8f0edc5f39915ce`（CI 全绿；A/C Track1 最终复评 PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO（WO 收口复核进行中/待最终确认；暂不 PASS；2A-1 未完成）；13 文件/8 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @1bb8baea = A/C 初评 PASS WO（WO 收口复核进行中/待最终确认；暂不 PASS；2A-1 未完成）；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(b) WO 关闭复核：仍需补（暂不 PASS；2A-1 未完成），当前 A/C 初评 PASS WO + WO 收口复核进行中/待最终确认；PR #183 将有新普通 commit（Resident 检查大小写不敏感修复+大小写变体测试、README 28/28→29/29、-ExerciseBackupAcl 拒 TEMP 根自身+测试、重跑 drill-r2/重封/Windows/PR body/受控哈希/CI），当前 1bb8baea 哈希/r2 为当前候选待 B 最终同步；PR #177 @93f5aee 正由 A/C 侧 Grok QA ctx_b7280a28fa6c 复核中；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；受控脚本最终哈希/交付/ACL/隔离演练见 PR #177 §2.3/§2.5.1；**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**。

## 1. 取证（只读）
```powershell
[Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
[Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','User')
Test-Path 'C:\eaagp\secrets\resident.env'
Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' } | Select-Object TaskName,State
(Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem').Actions | Format-List
(Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem').Triggers | Format-List
```
期望：Machine 级为空、User 级有值；唯一规范任务 `MfgDshNodeAgentSystem` 存在；Action 指向 resident 启动脚本/`node resident.mjs`；Trigger 仅 Boot（不新增 Logon）；遗留 `MfgDshNodeAgentResident` 由维护窗口禁用（不删除）。（历史卡 0008 原命令针对 `MfgDshNodeAgentResident`；已按 2026-12-26 定案同步。）

## 2. 设置 Machine 级（需管理员）
```powershell
[Environment]::SetEnvironmentVariable('RESIDENT_CONFIG','C:\eaagp\secrets\resident.env','Machine')
[Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
```

## 3. 复核开机任务（如 Action/Trigger 缺失则修复）
```powershell
# 示例：确保规范任务 MfgDshNodeAgentSystem 以 SYSTEM/Highest 运行、仅 Boot 触发（按现场现有结构核对后再改）
$t = Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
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
