# 节点任务卡 0002（v2）：节点包升级 + resident 修复

- taskId：`node-task-0002-node-pkg-upgrade-and-repair`（不变，报告端点/token 沿用）
- 适用：测试节点（仅 C 盘；`C:\eaagp` 为安装根）
- 执行者：任意可运行 PowerShell 的 Agent（不依赖 DSH）
- 目标：升级节点包到 1.0.0；修 resident 路径与治理面/租户配置；启动并验证 node-agent 真正在跑

## v2 相对 v1 的变更（2026-11-26）

1. 脚本换成 v1.1：sha256 `02d127762a7f185d4c2ec6896b356b7fc868a7611b29dc1234ae8d186cbe4088`（26594 B）。
2. 新增 `-AdoptFromConfig`：把 `config.env` 的 `CONTROL_PLANE / NODE_ID / INSTANCE_ID / TENANT_ID / DEPLOYMENT_ENV / MTLS_*` 合并进 `resident.env`。**v1 只修路径，resident 拿模板默认 `http://localhost:3000` 必然起不来。**
3. 新增 `-TenantId`：`config.env` 里没有 `TENANT_ID` 时直接指定。**模板默认 `TENANT_ID=default` 会被治理面 403 `TENANT_ACCESS_DENIED`（node cannot select another tenant）**；本机正确值是 `tenant-a`。
4. 启动后是真实健康检查（`state.childPid` + 存活 + 日志 `agent started` 且无失败/退出），不再“数到 1 个 node.exe 就算成功”。
5. 失败（含异常）也会写 `status=FAILED` 报告并带日志尾。
6. 新增 `-SkipPayload`（只修配置、不重灌 payload）与 `-CheckOnly`（只体检）。
7. 报告端点**已上线**，无需等部署。

## 1. 下载并校验

```powershell
$base = "https://eaagp.lcetron.com:4433/tools"
Invoke-WebRequest "$base/eaagp-node-pkg-1.0.0.zip" -OutFile "$env:TEMP\eaagp-node-pkg-1.0.0.zip" -UseBasicParsing
Invoke-WebRequest "$base/upgrade-and-repair-node.ps1" -OutFile "$env:TEMP\upgrade-and-repair-node.ps1" -UseBasicParsing
Get-FileHash "$env:TEMP\eaagp-node-pkg-1.0.0.zip" -Algorithm SHA256
# 期望 bc4f3f9bffe883a5c2359cc0258eb733fad2a359e90ffa90d3ef93503765d4ca
Get-FileHash "$env:TEMP\upgrade-and-repair-node.ps1" -Algorithm SHA256
# 期望 02d127762a7f185d4c2ec6896b356b7fc868a7611b29dc1234ae8d186cbe4088
```

## 2. 先确认节点租户

`resident.env` 里的 `TENANT_ID` 必须等于该节点在治理面的 `tenant_id`（本机 `tenant-a`）。
查法（需要该节点 mTLS 证书）：`GET https://eaagp.lcetron.com:4433/api/v1/nodes`，取 `id=node.win.1` 的 `tenant_id`；或由 Manager 告知。

## 3. 预览（不改文件）

```powershell
cd C:\eaagp\node-agent
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\upgrade-and-repair-node.ps1" `
  -ZipPath "$env:TEMP\eaagp-node-pkg-1.0.0.zip" -AdoptFromConfig -TenantId tenant-a
```

期望看到：

- `将从 config.env 合并: CONTROL_PLANE, DEPLOYMENT_ENV, INSTANCE_ID, MTLS_CA_FILE, MTLS_CLIENT_CERT_FILE, MTLS_CLIENT_KEY_FILE, NODE_ID`
- `TENANT_ID 指定为: tenant-a`
- `CONTROL_PLANE: https://… -> 治理面可达: …:4433`
- `resident.env: 删除 N 个被替换变量（含 4 个绝对路径），写入 M 个`

## 4. 执行

```powershell
cd C:\eaagp\node-agent
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\upgrade-and-repair-node.ps1" `
  -ZipPath "$env:TEMP\eaagp-node-pkg-1.0.0.zip" `
  -Apply -AdoptFromConfig -TenantId tenant-a `
  -ReportPath "C:\eaagp\secrets\node-task-report.json"
```

脚本动作：停 resident/node-agent → 备份 `C:\eaagp\backups\node-upgrade-<stamp>\payload`
→ 解压复制 payload（不动 config.env）→ 修 resident.env（4 个相对路径 + 合并治理面/租户键）
→ 建 runtime/node-workspace/artifacts → 启动 resident → 健康检查 + D1-C → 写报告。

只改配置、重灌过 payload 时，加 `-SkipPayload` 再跑一次即可（步骤里会记 `copy-payload=SKIPPED`）。

## 5. 复验 / 回滚

```powershell
# 只体检（不落盘，退出码 0=健康）
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\upgrade-and-repair-node.ps1" -CheckOnly -NodeAgentDir C:\eaagp\node-agent

# 失败时回滚（保留备份目录）
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\upgrade-and-repair-node.ps1" `
  -Rollback -Apply -BackupDir "C:\eaagp\backups\node-upgrade-<stamp>\payload"
```

> `-CheckOnly` 依赖 `Get-Process` 能看到子进程。若 Agent 跑在受限沙箱/其它会话里，可能误报“不在运行”——以节点用户或管理员身份运行。

## 6. 报告回传

端点已上线（无效 token 返回 403，说明路由在验 token）：

```powershell
$json = Get-Content "C:\eaagp\secrets\node-task-report.json" -Raw -Encoding UTF8
Invoke-RestMethod -Method Post `
  -Uri "https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0002-node-pkg-upgrade-and-repair/report" `
  -Headers @{ 'x-node-task-token' = '<由 Manager 单独下发的 token>' } `
  -ContentType 'application/json' -Body $json
```

脚本也可直接上传：加 `-PostTo <上面的 Uri> -Token <token>`（token 不要写进任务卡/日志）。

## 7. 期望结果（全部满足才算成功）

- 脚本退出码 0，报告 `status=SUCCESS`
- `steps` 里 `start-resident=SUCCESS`，`evidence.health.ok=true` 且 `childPid>0`
- `C:\eaagp\runtime\node-agent-resident-state.json` 的 `childPid` 进程存活
- `node-agent-resident-supervisor.log` 出现 `agent started pid=…`，其后无 `agent start failed` / `agent exited`，且约 60s 后出现 `reached stable runtime`
- 治理面 `GET /api/v1/runtime-instances`：该实例 `status=ready`、`last_heartbeat` 持续更新
- 无 `erp MCP registration enabled` / `DSH gateway token ready`（D1-C 保持停用）

## 8. 失败处理

- 先看 `evidence.health.reason` 与 `evidence.health.logTail`：
  - `403 TENANT_ACCESS_DENIED` → `TENANT_ID` 与节点租户不一致，用 `-TenantId <tenant>`；
  - `agent start failed:` + 空消息 → 治理面不可达（CONTROL_PLANE/mTLS）；
  - `childPid … 不在运行` → 子进程起了又退，取 `C:\eaagp\runtime\node-agent-resident.err.log`；
  - `没有 agent started` → 没过 enrollment。
- 保留 `C:\eaagp\runtime\*.log`、`C:\eaagp\secrets\node-task-report.json`，按 §5 回滚。
- 不要反复重启（最多 2 次）；重复执行升级最多 2 次。

## 9. 约束与遗留

- 不改 `C:\eaagp\node-agent\config.env` 的密钥内容；不打印 token/证书。
- `-AdoptFromConfig` 会把该节点 `config.env` 的 `NODE_ID/INSTANCE_ID` 带进 `resident.env` 并复用其 mTLS 证书；若该节点需要独立身份，先由 Manager 签发证书。
- **开机自启**：本机 `MfgDshNodeAgentResident` 任务当前不存在，注册需管理员权限（`install-resident-task.cmd`）。未注册前，注销/重启后 resident 不会自动拉起，需要人工或改由 SYSTEM 主任务托管。
- **attestation**：若 `node-agent-resident.err.log` 持续出现 `SHR_ATTESTATION_INVALID`，说明会话清单拉取被拒；心跳/ready 可能正常但任务执行会受影响，需单独排查（上下文密钥/attestation），不属于本卡范围。
