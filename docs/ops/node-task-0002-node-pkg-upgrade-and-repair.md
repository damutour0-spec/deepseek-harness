# 节点任务卡 0002：节点包升级 + resident 路径修复

- taskId：`node-task-0002-node-pkg-upgrade-and-repair`
- 适用：测试节点（仅 C 盘；C:\eaagp 为安装根）
- 执行者：任意可运行 PowerShell 的 Agent（不依赖 DSH）
- 目标：升级节点包到 1.0.0，并修复 resident.env 的 E: 绝对路径（改相对路径），启动并自检 D1-C

## 1. 下载（服务器静态）
```powershell
$base = "https://eaagp.lcetron.com:4433/tools"
Invoke-WebRequest "$base/eaagp-node-pkg-1.0.0.zip" -OutFile "$env:TEMP\eaagp-node-pkg-1.0.0.zip" -UseBasicParsing
Invoke-WebRequest "$base/upgrade-and-repair-node.ps1" -OutFile "$env:TEMP\upgrade-and-repair-node.ps1" -UseBasicParsing
Get-FileHash "$env:TEMP\eaagp-node-pkg-1.0.0.zip" -Algorithm SHA256
# 期望 bc4f3f9bffe883a5c2359cc0258eb733fad2a359e90ffa90d3ef93503765d4ca
Get-FileHash "$env:TEMP\upgrade-and-repair-node.ps1" -Algorithm SHA256
```

## 2. 预览（不改文件）
```powershell
cd C:\eaagp\node-agent
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\upgrade-and-repair-node.ps1" `
  -ZipPath "$env:TEMP\eaagp-node-pkg-1.0.0.zip"
```
期望：显示将备份、停止 resident、复制 payload、删除 4 个绝对路径变量、写相对路径、启动自检。

## 3. 执行（升级 + 修复 + 启动 + 报告）
```powershell
cd C:\eaagp\node-agent
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\upgrade-and-repair-node.ps1" `
  -ZipPath "$env:TEMP\eaagp-node-pkg-1.0.0.zip" `
  -Apply `
  -ReportPath "C:\eaagp\secrets\node-task-report.json"
```
脚本会：
1. 停止 resident/node-agent（不调用 npm）
2. 备份 `node-agent`/`bundles`/`resident.env` 到 `C:\eaagp\backups\node-upgrade-<stamp>\payload`
3. 解压并复制新包 payload（不覆盖 config.env / resident.env）
4. 修复 resident.env：删除 E: 的 `RESIDENT_LOG_DIR/DSH_CWD/DSH_BUNDLE_ROOT/ARTIFACT_ROOT`，写相对路径 `..\runtime`/`..\node-workspace`/`..\bundles`/`..\artifacts`
5. 创建 `C:\eaagp\{runtime,node-workspace,artifacts}`
6. 启动 resident（`RESIDENT_CONFIG` 相对指向 resident.env）
7. 自检 D1-C（日志无 `erp MCP registration`/`DSH gateway token ready`）
8. 写报告 JSON 到 `C:\eaagp\secrets\node-task-report.json`

## 4. 报告回传（端点部署后）
```powershell
$json = Get-Content "C:\eaagp\secrets\node-task-report.json" -Raw -Encoding UTF8
Invoke-RestMethod -Method Post `
  -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0002-node-pkg-upgrade-and-repair/report" `
  -Headers @{ 'x-node-task-token' = '<由 Manager 单独下发的 token>' } `
  -ContentType 'application/json' -Body $json
```
> 若端点尚未部署（404/502）：保留本地报告文件，稍后重试；或把文件内容发给 Manager。

## 5. 期望结果
- resident 启动、node-agent 进程存在
- `C:\eaagp\runtime\node-agent-resident-supervisor.log` 有启动记录
- 无 `erp MCP registration enabled` / `DSH gateway token ready`（D1-C 停用）
- 心跳恢复（治理面可查 node.win.1 last_seen 更新）
- 报告文件 `C:\eaagp\secrets\node-task-report.json` 存在，`status=SUCCESS`（或 PARTIAL/FAILED 含原因）

## 6. 失败处理
- 启动失败：保留 `C:\eaagp\runtime\*.log` 与 `C:\eaagp\secrets\node-task-report.json`；执行回滚：
  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\upgrade-and-repair-node.ps1" `
    -Rollback -Apply -BackupDir "C:\eaagp\backups\node-upgrade-<stamp>\payload"
  ```
- 报告失败：仍须上传/回传日志；不要反复重启（最多 2 次）

## 7. 约束
- 不改 `C:\eaagp\node-agent\config.env` 的密钥内容；不打印 token；不重复执行升级超过 2 次
- 执行完毕必须产出报告（本地或上传）
