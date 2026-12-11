# 节点任务卡 0003：DSHResource attestation 修复（公钥取证 + 重注册/修复）

- taskId：`node-task-0003-resource-attestation-repair`
- 适用：测试节点（C:\eaagp）
- 背景：`flt_dsh_resource.attestation_state=INVALID_SECURITY`（挑战签名验证失败），导致 `listPendingSessions` 403 `SHR_ATTESTATION_INVALID`；根因大概率是修复 resident 路径后 `ARTIFACT_ROOT` 变化 → 资源密钥重新生成，治理面仍登记旧公钥。
- 目标：导出节点**当前**资源公钥，交由 Manager 修复注册表；随后重启 node-agent 触发强制 attest，状态恢复 `VALID`。

## 1. 下载取证脚本（服务器静态）
```powershell
$base = "https://eaagp.lcetron.com:4433/tools"
Invoke-WebRequest "$base/resource-pubkey-report.mjs" -OutFile "C:\eaagp\node-agent\resource-pubkey-report.mjs" -UseBasicParsing
Get-FileHash "C:\eaagp\node-agent\resource-pubkey-report.mjs" -Algorithm SHA256
```

## 2. 取证（只读，不改任何配置/密钥）
```powershell
cd C:\eaagp\node-agent
node .\resource-pubkey-report.mjs --out C:\eaagp\secrets\resource-pubkey.json
Get-Content C:\eaagp\secrets\resource-pubkey.json -Encoding UTF8
```
期望 JSON 含：`ok=true`、`nodeId=node.win.1`、`instanceId=dsh.win.1`、`tenantId=tenant-a`、`artifactRoot`、`keyId`、`publicKeyPem`（`-----BEGIN PUBLIC KEY-----`）。
- 若返回 `RESOURCE_KEY_MISSING`：说明资源私钥丢在旧路径；先报告（不要自动重建），Manager 再决定重建/重注册。
- 若 `INSTANCE_ID_MISSING`：检查 resident.env 是否有 `INSTANCE_ID`。

## 3. 回传报告
```powershell
$script = Get-Content "C:\eaagp\secrets\resource-pubkey.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$report = [ordered]@{
  reportId = [guid]::NewGuid().ToString()
  taskId   = 'node-task-0003-resource-attestation-repair'
  status   = 'SUCCESS'
  startedAt = (Get-Date).ToUniversalTime().ToString('o')
  finishedAt = (Get-Date).ToUniversalTime().ToString('o')
  steps = @(
    @{ name='derive-public-key'; status='SUCCESS'; detail=$script.keyId },
    @{ name='await-manager-repair'; status='PENDING'; detail='Manager 修复 flt_dsh_resource 公钥' },
    @{ name='restart-attest'; status='PENDING'; detail='重启 node-agent 触发 force attest' }
  )
  summary = 'resource public key collected'
  evidence = @{ publicKeyPem = $script.publicKeyPem; keyId = $script.keyId; keyFile = $script.keyFile; artifactRoot = $script.artifactRoot; nodeId = $script.nodeId; instanceId = $script.instanceId; tenantId = $script.tenantId }
}
$body = $report | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0003-resource-attestation-repair/report" `
  -Headers @{ 'x-node-task-token' = '<Manager 下发 token>' } -ContentType 'application/json' -Body $body
```

## 4. Manager 修复（服务器侧，由 Manager 执行并记录证据）
1. 读取报告中的 `publicKeyPem` / `keyId` / `tenantId` / `nodeId` / `instanceId`
2. 备份 `flt_dsh_resource` 行（JSON）
3. 更新该 resource 行：`node_public_key=<PEM>`、`node_key_id=<keyId>`、`attestation_state='MISSING'`（有效期由下一次 attest 刷新）
4. 通知节点重启 node-agent（见第 5 步）

## 5. 节点重启并验证（Manager 修复完成后执行）
```powershell
# 停 resident 后重启（或按现有方式）
cd C:\eaagp\node-agent
npm run resident:stop
Start-Sleep -Seconds 3
$env:RESIDENT_CONFIG = '..\secrets\resident.env'
npm run resident
Start-Sleep -Seconds 25
Get-Content C:\eaagp\runtime\node-agent-resident.err.log -Tail 30
```
期望：日志无 `SHR_ATTESTATION_INVALID`；治理面资源 `attestation_state=VALID`；`listPendingSessions` 返回 200。

## 6. 报告回传（最终）
把重启后的日志摘要 + 观察结果追加为第二个报告（同 taskId，新 reportId，`status=SUCCESS/PARTIAL/FAILED`，`steps` 更新 `restart-attest`）。

## 7. 回滚/失败处理
- 仅改治理面 DB 一行（有备份 JSON）；节点侧只重启，无配置变更
- 若重启后仍 403：收集 `node-agent-resident.err.log`（最近 100 行）+ 治理面资源行 + `flt_resource_attestation` 最新 FAIL 行，回传报告后停止重试（避免反复失败）
