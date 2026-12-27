# 节点任务卡 0008：D-G 收尾 —— Machine 级 RESIDENT_CONFIG + 开机任务复核

- taskId：`node-task-0008-machine-resident-config`
- 适用：测试节点 `C:\eaagp`（Windows，管理员 PowerShell）
- 目标：补齐 D-G 遗留——`RESIDENT_CONFIG` 从 User 级提升为 **Machine 级**，并复核开机计划任务，使 SYSTEM/开机启动也能读到 resident 配置。
- 前置：secrets 已迁至 `C:\eaagp\secrets`（卡 0004 已完成）；`resident.env` 存在且 ACL 已收紧。

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变本卡 2026-11 历史记录）**：S0-2 根因追溯到本卡 11-30 将 `MfgDshNodeAgentResident` 改为 SYSTEM+Logon/Boot 且未清理默认 72h/电池策略，叠加 12-07 恢复卡另注册 `MfgDshNodeAgentSystem`，导致双 SYSTEM 任务共存（MATCH_COUNT=2）；72h 到期终止未恢复（S0-1）。**Owner 2026-12-26 定案**：唯一规范任务保留 **`MfgDshNodeAgentSystem`**（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；Owner 2A-2 独立节点维护窗口先导出备份 XML 再**禁用（不删除）`MfgDshNodeAgentResident`**，**不新增 Logon 触发**；P0 显式过滤 Disabled 遗留任务并记录；PR #183 `deploy/node/install-resident-task.cmd` 为遗留 tombstone（拒绝注册/运行），`deploy/node/install-system-task.cmd` 按导出 XML 注册且需显式 `/INSTALL`（RECONSTRUCTED/PENDING A/C REVIEW）；均**未执行**。S0-4 配置收敛（`SESSION_PROTOCOL_ENABLED=true`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE` 绝对路径、受限 `session-trusted-public-keys.json`、卫生项）在Owner 2A-2 独立节点维护窗口执行，**升级窗口维持零配置变更**；当前阶段 1 零节点/零生产写入、全部 NOT RUN。
>
> **2026-12-26 最终值补充（WO 关闭修复；B 同步）**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（CI 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；13 文件/9 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；受控脚本最终哈希/交付/ACL/隔离演练见 PR #177 §2.3/§2.5.1；**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**。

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
