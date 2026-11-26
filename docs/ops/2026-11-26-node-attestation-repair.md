# 节点 DSHResource attestation 修复记录（2026-11-26）

- 节点：`node.win.1` / `dsh.win.1` / tenant-a
- 问题：`listPendingSessions` 持续 403 `SHR_ATTESTATION_INVALID`；`flt_dsh_resource.attestation_state=INVALID_SECURITY`
- 影响：心跳/ready 正常，但节点拉取待执行会话被拒，任务执行受影响

## 1. 根因
1. 修复 `resident` 路径时 `ARTIFACT_ROOT` 从旧路径变为 `C:\eaagp\artifacts`，节点资源密钥重新生成（新 keyId `key.d21428fa20f92e7c`）
2. 治理面 `flt_dsh_resource` 仍登记旧公钥（keyId `key.52c834644296c1ff`）→ 节点用新私钥签名 → 验签失败 → `INVALID_SECURITY`
3. 重启后未发起 attest 的二次原因：`resident.env` 缺 `SESSION_RESOURCE_ID` → `renewAttestation()` 直接 return

## 2. 处置过程
| 步骤 | 证据 |
|---|---|
| 节点取证（node-task-0003） | 报告 PERMIT @ 04:42:23Z；新公钥 PEM（sha256 `d21428fa…2402`）、keyId `key.d21428fa20f92e7c`、keyFile `C:\eaagp\artifacts\dsh.win.1\resource-key.ed25519.pkcs8` |
| 备份资源行 | `/opt/eaagp/backups/dsh-resource-20261126-124623.json`（1473 B） |
| 修复注册表 | `node_public_key`=新 PEM、`node_key_id=key.d21428fa20f92e7c`、`attestation_state=MISSING` |
| 补 `SESSION_RESOURCE_ID`/`SESSION_TENANT_ID` | 节点 `resident.env`（Human 执行） |
| 重启 node-agent | 04:55:08Z 强制 attest 成功 |

## 3. 最终验证（服务器侧）
```
flt_dsh_resource: attestation_state=VALID, attested_at=2026-11-26 04:55:08Z,
                  attestation_expires_at=2026-11-26 16:55:08Z,
                  node_key_id=key.d21428fa20f92e7c
flt_resource_attestation: PASS @ 04:55:08Z（新 keyId）
authorization_decisions >= 05:00Z: 0 条（此前 mkt.session.read DENY 54 → 0）
node.win.1: status=registered, last_seen=2026-11-26 04:58:05Z
erp_audit_event: max(sequence)=95（无新增 → D1-C 保持，无 ERP MCP 活动）
```

## 4. 同时完成
- 节点升级/修复脚本 **v1.1** 已通过 `node-task-0002-artifacts` 回传并发布：
  - 脚本 sha256 `02d127762a7f185d4c2ec6896b356b7fc868a7611b29dc1234ae8d186cbe4088`（26594 B）
  - 任务卡 v2 sha256 `f7b5283ee86bbb6ba5c1e1ed0e86df9bcde3295b981d44aebedb13f6be772a4c`（6936 B）
  - 已归档仓库 `5021f03`；服务器 `/tools/upgrade-and-repair-node.ps1`、`/tools/node-tasks/node-task-0002-...md`

## 5. 遗留
| 项 | 状态 |
|---|---|
| 节点包 payload 是否已升级 | 未确认（成功那次用了 `-SkipPayload`）；建议再跑一次 `-Apply -AdoptFromConfig -TenantId tenant-a`（不带 `-SkipPayload`） |
| 开机自启 `MfgDshNodeAgentResident` | 未注册（需管理员 `install-resident-task.cmd`） |
| D-G secrets 迁移（`C:\eaagp\secrets` + ACL） | 未做（当前 resident.env 在 node-agent 目录） |
| RIT 节点消费 / D-J enforce | 待后续（P1-7 节点接入未做） |
| P1-9 场景 A/B | 待 RAGFlow/QMS 环境 |

## 6. 回滚
- 资源行：用备份 JSON 恢复；节点侧无持久改动（仅 resident.env 增两行）
- 若需恢复旧公钥：`UPDATE flt_dsh_resource SET node_public_key=<backup>, node_key_id='key.52c834644296c1ff', attestation_state='INVALID_SECURITY' WHERE resource_id='dshres.tenant-a.node.win.1.dsh.win.1'`

## 7. 后续验证（2026-11-26 13:03）
- 节点第二次执行（payload 升级，不再 `-SkipPayload`）：报告 `20261126T050132913Z-04faf6b9-…json`，steps 含 `expand=SUCCESS`、`copy-payload=SUCCESS`、`self-check-d1c=SUCCESS`，`status=SUCCESS`
- `flt_dsh_resource`：`attestation_state=VALID`，`attestation_expires_at=2026-11-26 17:02:50Z`（再次续期成功），`node_key_id=key.d21428fa20f92e7c`
- `node.win.1 last_seen=2026-11-26 05:03:02Z`（心跳持续）
- `erp_audit_event max(seq)=95`（无新增 → D1-C 保持）
- 开机自启：Human 已执行（服务器侧不可见，需节点 `schtasks /Query /TN MfgDshNodeAgentResident` 复核）

## 8. D-G Secrets 迁移（2026-11-26 13:11，报告 PARTIAL）
- 报告：`node-task-0004-secrets-migration/20261126T051143690Z-08c3f7dd-….json`（PERMIT @ 05:11:43Z）
- 结果：`status=PARTIAL`；`stop-resident/migrate-secrets/acl/restart/verify = SUCCESS`；`set-machine-env = SKIPPED`
- 证据：`C:\eaagp\secrets`（resident.env + node.win.1.pem/key + server-ca.pem + erp-mcp.jwt 已移入）；备份 `C:\eaagp\secrets\.migration-backup\20261126-130855`；`broadAceCount=0`；node-agent 内无凭据文件；resident supervisor 29320 / agent 40068；node ready、drift=false、attestation 续期
- 治理面：`node.win.1 last_seen=05:17:02Z`；`attestation_state=VALID`（expires 17:10Z，key.d21428fa…）；`erp_audit max(seq)=95`（D1-C 保持）
- 遗留：`RESIDENT_CONFIG` 仅 **User 级**环境变量；未设 Machine 级 → 开机/SYSTEM 计划任务上下文可能读不到。建议管理员设置 Machine 级并复核 `MfgDshNodeAgentResident` 任务账号
