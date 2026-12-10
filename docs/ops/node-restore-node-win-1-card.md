# 任务卡：恢复生产节点 node.win.1

- 日期：2026-12-07
- 目标：让 `node.win.1` 重新上线，恢复心跳、mTLS、RIT 与能力上报，为 C1 enforce 正向验收提供节点。
- 适用：测试机 / 原生产节点机（Windows，管理员 PowerShell）
- 状态：**PREPARED — 待测试机执行**

## 1. 当前事实（治理面只读）
| 项 | 值 |
|---|---|
| 节点 | `node.win.1` |
| 资源 | `dshres.tenant-a.node.win.1.dsh.win.1` |
| 租户 | `tenant-a` |
| 注册状态 | `REGISTERED` |
| 证书指纹 | `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A` |
| last_seen/last_heartbeat | 空（无心跳） |
| 本机现状 | `C:\eaagp` 不存在；`MfgDshNodeAgentResident` 指向实验室 `E:\...\node-agent\resident.mjs`（node-dsh-02），已于 2026-12-04 19:30 停止 |

## 2. 恢复前置（必须全部满足）
1. **p1-24 节点包**：`eaagp-node-pkg-1.0.0-p1-24.zip`
   - sha256 `9ba1b281aee36389fab7b6031f272d0f4d35785bfdc0f4c1ce434d5b1ee2b38f`
2. **mTLS 客户端证书/私钥/CA**（必须与上述指纹一致）
   - 若原 `C:\eaagp\secrets` 有备份：恢复
   - 若证书丢失：**不得伪造**；需管理员在治理面重新签发 enrollment token/证书，旧指纹作废
3. **生产连接参数**（从治理面/原配置确认）
   - `CONTROL_PLANE=https://eaagp.lcetron.com:4433`
   - `NODE_ID=node.win.1`、`INSTANCE_ID=node.win.1`、`TENANT_ID=tenant-a`
   - `RUNTIME_IDENTITY_ENABLED=true`
   - `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE`
   - QMS/ERP 所需 token 文件（`C:\eaagp\secrets\...`）
4. **磁盘/权限**：`C:\eaagp\secrets` 仅 SYSTEM/管理员可读

## 3. 执行步骤（管理员 PowerShell）
```powershell
# 0) 记录旧任务并停用实验室任务（避免抢锁）
Get-ScheduledTask -TaskName 'MfgDshNodeAgentResident' | Select-Object TaskName,State
Stop-ScheduledTask -TaskName 'MfgDshNodeAgentResident' -ErrorAction SilentlyContinue
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*node-agent*' } | Stop-Process -Force

# 1) 目录
New-Item -ItemType Directory -Force C:\eaagp\node-agent,C:\eaagp\secrets,C:\eaagp\logs,C:\eaagp\artifacts | Out-Null

# 2) 下载/校验 p1-24 包
Invoke-WebRequest 'https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-24.zip' -OutFile C:\eaagp\pkg.zip -UseBasicParsing
(Get-FileHash C:\eaagp\pkg.zip -Algorithm SHA256).Hash.ToLower()
# 必须 = 9ba1b281aee36389fab7b6031f272d0f4d35785bfdc0f4c1ce434d5b1ee2b38f

# 3) 解包并复制（保留 config.env/resident.env/secrets）
Expand-Archive C:\eaagp\pkg.zip C:\eaagp\pkg -Force
# 按包内 staging 结构复制到 C:\eaagp\node-agent（payload 内含 node-agent.mjs 等）

# 4) 写入生产配置（示例，证书路径按实际）
@'
CONTROL_PLANE=https://eaagp.lcetron.com:4433
NODE_ID=node.win.1
INSTANCE_ID=node.win.1
TENANT_ID=tenant-a
RUNTIME_IDENTITY_ENABLED=true
MTLS_CLIENT_CERT_FILE=C:\eaagp\secrets\node.crt
MTLS_CLIENT_KEY_FILE=C:\eaagp\secrets\node.key
MTLS_CA_FILE=C:\eaagp\secrets\ca.crt
ARTIFACT_ROOT=C:\eaagp\artifacts
RESIDENT_LOG_DIR=C:\eaagp\logs
'@ | Set-Content C:\eaagp\node-agent\resident.env -Encoding UTF8

# 5) 注册 SYSTEM 开机任务（管理员）
# 复用仓库 deploy/install-system-task-elevated.ps1，或按 0011 卡配置
# 任务：SYSTEM / RunLevel Highest / AtStartup / C:\eaagp\node-agent\resident.mjs

# 6) 启动并验证
Start-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
Get-Content C:\eaagp\logs\resident.log -Tail 50
```

## 4. 验收标准（全部满足）
1. 治理面 `flt_dsh_resource.last_seen` / `last_heartbeat_at` 恢复更新
2. 节点 `registration_status=REGISTERED`，证书指纹与记录一致
3. capabilities 含 `knowledge.reference.v1`、`ontology.artifact.v1`
4. RIT 获取成功（source=rit）；QMS MCP tokenSource=rit
5. 任务为 SYSTEM / RunLevel Highest / AtStartup，restart=0
6. 无 `digest mismatch`、`INV-01`、mTLS/证书错误
7. C1 enforce 正向验收可执行（不再是“节点不在线”）

## 5. 失败/停止条件
- 证书指纹不匹配 → 停止；走重新签发流程，禁止伪装/复制他节点证书
- 心跳不恢复 → 检查 CONTROL_PLANE/DNS/443/CA/时钟
- 410/401/证书错误 → 停止并上报治理面
- 出现能力/工件异常 → 保留日志，不降级绕过

## 6. 回滚
- 停止 SYSTEM 任务；恢复旧实验室任务（若需）
- 保留 `C:\eaagp` 日志与配置，不删除证据
- 治理面节点状态若被重新注册，需管理员确认旧指纹/新证书映射

## 7. 需要 Human 提供
1. 测试机地址/登录方式（RDP/本机管理员）
2. mTLS 证书/私钥/CA 是否有备份；若无，是否授权重新签发
3. 执行窗口（建议避开 C1 授权 B 观测窗口）
