# 任务卡：恢复生产节点 node.win.1

- 日期：2026-12-07
- 目标：让 `node.win.1` 重新上线，恢复心跳、mTLS、RIT 与能力上报，为 C1 enforce 正向验收提供节点。
- 适用：测试机 / 原生产节点机（Windows，管理员 PowerShell）
- 状态：**PREPARED — 待测试机执行**

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变本卡 2026-12-07 历史记录）**：S0 只读调查（PR #177/本地证据）确认 `node.win.1` 仍离线且两 SYSTEM 任务共存（`MfgDshNodeAgentResident` 72h 到期终止未恢复；`MfgDshNodeAgentSystem` 仅 Boot 触发、开机竞争返回 1）。**Owner 2026-12-26 定案**：唯一规范任务保留 **`MfgDshNodeAgentSystem`**（SYSTEM/Highest、仅 Boot 触发、`ExecutionTimeLimit=PT0S`、RestartOnFailure 3×PT1M、电池允许），Owner 2A-2 独立节点维护窗口先导出备份 XML 再**禁用（不删除）`MfgDshNodeAgentResident`**，**不新增 Logon 触发**；`deploy/node/install-resident-task.cmd`（PR #183，遗留 tombstone 拒绝注册/运行）不得使用；`deploy/node/install-system-task.cmd` 按导出 XML 注册且需显式 `/INSTALL`（RECONSTRUCTED/PENDING A/C REVIEW）；`deploy/node/tasks/MfgDshNodeAgentSystem.xml` 为重建 XML；均**未执行**。旧包 `1.0.0-p1-24`/`p1-25-b1` 为历史身份（旧 `p1-25-b1` 已 superseded）；item 117 新 C1 LF 身份为基线 `1.0.0-p1-25-b1-lf1`（`c1db68ad…91630`）与目标 `1.0.0-p1-26-item117-lf1`（`782963ab…bd2a0`，见 PR #177 §2.3/PR #183）。本卡仅历史恢复参考，不构成当前执行授权；阶段 1 已完成 A/C 最终 PASS；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；阶段 1 零节点/零生产写入。
>
> **2026-12-26 最终值补充（WO 关闭修复；B 同步）**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（CI 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；13 文件/9 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；受控脚本最终哈希/交付/ACL/隔离演练见 PR #177 §2.3/§2.5.1；**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**（仅使用受控 `deploy/node/install-*.cmd` 且需 A/C 复核与授权）。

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
4. **磁盘/权限**：`C:\eaagp\secrets` 及信任库 ACL 与 S0 实测 secrets 目录 ACL 一致（NT AUTHORITY\SYSTEM/Administrators FullControl + 明确 ops/交互账户仅 Read）：NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL）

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

# 5) 注册/确认唯一规范 SYSTEM 开机任务（管理员；2026-12-26 同步）
# 规范任务：MfgDshNodeAgentSystem（SYSTEM / RunLevel Highest / 仅 Boot 触发 / ExecutionTimeLimit=PT0S /
#           RestartOnFailure 3×PT1M / 电池允许 / C:\eaagp\node-agent\resident.mjs）
# 优先按 PR #183 重建 XML `deploy/node/tasks/MfgDshNodeAgentSystem.xml` + `deploy/node/install-system-task.cmd`
# （需显式 /INSTALL；RECONSTRUCTED/PENDING A/C REVIEW；未执行），或按现场导出 XML 核对；
# 先导出备份 XML，再禁用（不删除）遗留 MfgDshNodeAgentResident；不新增 Logon 触发；
# 不使用遗留 tombstone `deploy/node/install-resident-task.cmd`（拒绝注册/运行）。

# 6) 启动并验证
Start-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
Get-Content C:\eaagp\logs\resident.log -Tail 50
```

## 4. 验收标准（全部满足）
1. 治理面 `flt_dsh_resource.last_seen` / `last_heartbeat_at` 恢复更新
2. 节点 `registration_status=REGISTERED`，证书指纹与记录一致
3. capabilities 含 `knowledge.reference.v1`、`ontology.artifact.v1`
4. RIT 获取成功（source=rit）；QMS MCP tokenSource=rit
5. 唯一规范任务 `MfgDshNodeAgentSystem` 为 SYSTEM / RunLevel Highest / 仅 Boot 触发（AtStartup）/ `ExecutionTimeLimit=PT0S` / RestartOnFailure 3×PT1M / 电池允许；遗留 `MfgDshNodeAgentResident` 已备份 XML 后禁用（不删除）；不新增 Logon 触发；restart=0
6. 无 `digest mismatch`、`INV-01`、mTLS/证书错误
7. C1 enforce 正向验收可执行（不再是“节点不在线”）

## 5. 失败/停止条件
- 证书指纹不匹配 → 停止；走重新签发流程，禁止伪装/复制他节点证书
- 心跳不恢复 → 检查 CONTROL_PLANE/DNS/443/CA/时钟
- 410/401/证书错误 → 停止并上报治理面
- 出现能力/工件异常 → 保留日志，不降级绕过

## 6. 回滚
- 停止规范任务；按备份 XML 恢复旧任务/遗留任务状态（若需）；不得删除备份 XML/旧任务；回滚后仍须遵守唯一启用任务约束
- 保留 `C:\eaagp` 日志与配置，不删除证据
- 治理面节点状态若被重新注册，需管理员确认旧指纹/新证书映射

## 7. 需要 Human 提供
1. 测试机地址/登录方式（RDP/本机管理员）
2. mTLS 证书/私钥/CA 是否有备份；若无，是否授权重新签发
3. 执行窗口（建议避开 C1 授权 B 观测窗口）
