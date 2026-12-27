# P1-8b：节点 Token/Config 卫生 + 节点包流水线 + erp-mcp.jwt 退役准备

- 状态：**脚本与文档已落地；生产迁移、轮换、停用、节点包发布均 NOT RUN**
- 日期：2026-11-25
- 分支：`feat/eaagp001-ontology-skill`
- 依据：[`node-token-hygiene.md`](./node-token-hygiene.md)、[`p1-7-runtime-identity-runbook.md`](./p1-7-runtime-identity-runbook.md)、
  [`p0-7-deploy-runbook.md`](./p0-7-deploy-runbook.md) §11/§12、`node-agent/README.md`
- 变更边界：只改 `deploy/**`、`node-agent/**`（脚本/文档/示例）、`docs/ops/**`、`bundles/**` 构建清单；
  未改运行语义、未执行生产操作、未使用真实凭据、未 push。
- 本文所有路径以生产现场为准（`C:\eaagp\...`）；脚本参数可覆盖，便于先在隔离目录演练。

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变本卡 2026-11-25 历史方案/脚本）**：本卡为历史迁移/打包方案，**阶段 1 未修改本卡脚本/产品代码**。Owner 2026-12-26 定案：① 唯一规范任务保留 `MfgDshNodeAgentSystem`（SYSTEM/Highest、仅 Boot 触发、PT0S、RestartOnFailure 3×PT1M、电池允许）；遗留 `MfgDshNodeAgentResident` 由 Owner 2A-2 独立节点维护窗口先备份 XML 再禁用（不删除），不新增 Logon 触发；`deploy/node/install-resident-task.cmd`（PR #183，tombstone 拒绝注册/运行）与 `install-system-task.cmd`（按导出 XML、需显式 `/INSTALL`，RECONSTRUCTED/PENDING A/C REVIEW）均未执行；② S0-3 采用 C1 统一 LF 重冻结（构建器文本 payload 规范化 LF、`.gitattributes` 钉 `node-agent/**`/`bundles/**` `text eol=lf`；PR #183）；旧 `1.0.0-p1-25-b1`（`da353ff1…67ccb`）**superseded**，新基线 `1.0.0-p1-25-b1-lf1`（`c1db68ad…91630`）/目标 `1.0.0-p1-26-item117-lf1`（`782963ab…bd2a0`）见 PR #177 §2.3；③ S0-4 方案 1（`_FILE` 优先 + 受限 `session-trusted-public-keys.json` + 维护窗口补两键 + 卫生项）在Owner 2A-2 独立节点维护窗口执行，**升级窗口维持零配置变更**；`RELEASE_TRUSTED_PUBLIC_KEYS` 迁移与 `task_run_lease_binding` ACTIVE=23 另案；④ 真实引擎 RAGFlow/ContextForge 凭据未交付继续 NOT RUN；⑤ 阶段 1 已完成 A/C 最终 PASS；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；阶段 1 零节点/零生产写入。
>
> **2026-12-26 最终值补充（WO 关闭修复；B 同步）**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（CI 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；13 文件/9 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；受控脚本最终哈希/交付/ACL/隔离演练见 PR #177 §2.3/§2.5.1；**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**。

---

## 1. 交付物

| # | 交付 | 文件 | 默认行为 |
|---|---|---|---|
| 1 | secrets 迁移 | `deploy/secrets/migrate-node-secrets.ps1` | **dry-run**；`-Apply` 才执行；`-Rollback` 按字节回滚 |
| 2 | secrets 脚本说明 | `deploy/secrets/README.md` | 命令速查 |
| 3 | 节点包构建 | `deploy/pkg/build-node-pkg.mjs` + `deploy/build-node-pkg.ps1` | 一条命令生成 zip/manifest/sha256 |
| 4 | 节点包校验 | `deploy/pkg/verify-node-pkg.mjs` + `deploy/verify-node-pkg.ps1` | 离线校验 manifest/逐文件 sha256/凭证扫描/确定性 |
| 5 | 确定性 zip 与扫描库 | `deploy/pkg/lib/zip.mjs`、`deploy/pkg/lib/secrets.mjs` | 固定时间戳、排序、无额外元数据 |
| 6 | erp-mcp.jwt 退役 | `deploy/secrets/retire-erp-mcp-token.ps1` | **dry-run**；`-Apply` 才执行；`-Rollback` 回滚 |
| 7 | 运行手册 | 本文件 | 迁移/轮换/停用/回滚/D1-C 验证 |
| 8 | 示例脱敏 | `node-agent/config.env.example`、`node-agent/resident.env.example` | 指向 `C:\eaagp\secrets`，无真实值 |

---

## 2. 执行边界与前置

**本卡实际执行**（可复核）：

- 脚本语法：PowerShell Parser 0 error；`node --check` 通过；
- 节点包：同一输入连续构建两次，zip sha256 完全一致；`verify-node-pkg.mjs` 全 PASS；
- 迁移/退役脚本：在 `deploy/dist/_migrate-test*`、`_retire-test` 隔离夹具上跑通 dry-run → apply → rollback；
- 凭证扫描：包内 64 个文件 0 findings；用伪造 JWT 验证扫描器能命中（仅本地命令行，不落盘）。

**执行任何生产步骤前需要**：

1. Human 授权的维护窗口与变更单；
2. 确认节点无 `RUNNING` TaskRun、`accept_new_tasks=false`；
3. 管理员 PowerShell（`icacls`、写入 `C:\eaagp`、可选设置机器级 env）；
4. 已明确节点运行账号：SYSTEM 计划任务用 `NT AUTHORITY\SYSTEM`；
   历史任务 `MfgDshNodeAgentResident`（当前用户 ONLOGON；**2026-12-26 起为遗留禁用任务，不得再作为规范入口**）用当前用户；当前唯一规范任务为 `MfgDshNodeAgentSystem`（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许；见上方同步注记）；
5. 已按字节备份 `config.env` / `resident.env`（脚本会自动备份到受限目录）。

---

## 3. Secrets 迁移（`C:\eaagp\secrets`）

### 3.1 目标布局

```text
C:\eaagp\secrets\                       ACL: inheritance:r; SYSTEM/Administrators F; 明确指定的节点本机 ops/交互账户 R（P0 记录实际 DOMAIN\user；禁止 Users/Authenticated Users/通配符；仅 Read/ReadAndExecute 白名单位掩码（Synchronize 允许；其它权限位 FAIL）；额外/未知主体 FAIL）
  resident.env                          # 全部运行时配置 + 密钥值 + *_FILE 指针（UTF-8 no BOM）
  session-trusted-public-keys.json      # S0-4 方案 1 会话信任库（JSON 合法；严格 ACL：仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL）；key 名非空）
  erp-mcp.jwt                           # ERP MCP Bearer（迁移后从 node-agent 目录移走）
  dsh-mcp-gateway.jwt                   # permission-pep /gateway/mcp/check Bearer
  .migration-backup\<stamp>\            # config.env / resident.env / 文件的按字节备份 + migration.json
  .retire-backup\<stamp>\               # 退役脚本的备份 + retire.json

C:\eaagp\node-agent\
  config.env                            # 只留非密配置；无密钥、无 *_FILE 指针；S0-4 卫生后移除 inline SESSION_TRUSTED_PUBLIC_KEYS、UTF-8 无 BOM、ACL 收紧
  （不再有 erp-mcp.jwt / resident.env / *.pem / *.key）
```

> **S0-4 方案 1 补充（2026-12-26，NOT RUN；Owner 2A-2 独立节点维护窗口）**：受限 `resident.env` 必须含 `SESSION_PROTOCOL_ENABLED=true` 与 `SESSION_TRUSTED_PUBLIC_KEYS_FILE`（绝对路径，`_FILE` 优先）；信任库 `session-trusted-public-keys.json` 须存在/可读/JSON 合法/严格 ACL（仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL））/key 名非空；完成迁移验证后移除 `config.env` inline `SESSION_TRUSTED_PUBLIC_KEYS` 残留、收紧 `config.env` ACL、UTF-8 无 BOM、归档/移除陈旧 `node-agent\resident.env`；非打印 keyId/指纹核验；`RELEASE_TRUSTED_PUBLIC_KEYS` 迁移另案；`task_run_lease_binding` ACTIVE=23 另案；**升级窗口不得夹带配置变更**。

要点：

- **路径指针本身也是线索**：`*_FILE=C:\eaagp\secrets\...` 不再出现在 Agent 可读的 `config.env`；
- 安装目录外的指针（如企业 PKI 目录）不搬文件，只把指针移入 `secrets\resident.env`；
- 同账号运行下 ACL 挡不住 Agent（见 `node-token-hygiene.md` §1.2）；迁移的价值是消除“顺手可读 + 路径线索”，
  真正的隔离仍是 P1 的独立账号 / 本地凭据代理。

### 3.2 前置检查

```powershell
# 节点机，管理员 PowerShell
cd C:\eaagp\node-agent
# 1) 停代理（确认无残留后继续）
npm run resident:stop
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*node-agent.mjs*' -or $_.CommandLine -like '*resident.mjs*' }
# 2) 备份（脚本也会做；这里额外留一份人工备份）
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item -LiteralPath C:\eaagp\node-agent\config.env "C:\eaagp\node-agent\config.env.manual-$stamp"
# 3) 记录现状（不打印值）
Get-ChildItem C:\eaagp\node-agent -File | Select-Object Name, Length, LastWriteTime
```

### 3.3 执行

```powershell
# 0) 计划（不建目录、不改文件、不改 ACL；会显示要移动的文件与密钥键名，值只显示长度）
powershell -NoProfile -ExecutionPolicy Bypass `
  -File C:\eaagp\deploy\secrets\migrate-node-secrets.ps1 `
  -NodeAgentDir C:\eaagp\node-agent -SecretsDir C:\eaagp\secrets `
  -NodeAccount "NT AUTHORITY\SYSTEM"

# 1) 执行（先确认 dry-run 输出符合预期）
powershell -NoProfile -ExecutionPolicy Bypass `
  -File C:\eaagp\deploy\secrets\migrate-node-secrets.ps1 `
  -NodeAgentDir C:\eaagp\node-agent -SecretsDir C:\eaagp\secrets `
  -NodeAccount "NT AUTHORITY\SYSTEM" -Apply

# 2) 若节点用历史当前用户 ONLOGON 任务运行：-NodeAccount 用当前身份（脚本默认值），不要传 SYSTEM
#    （2026-12-26 同步：当前规范任务为 MfgDshNodeAgentSystem/SYSTEM；遗留 ONLOGON Resident 已按维护窗口禁用）
# 3) 仅在需要时设置机器级 RESIDENT_CONFIG（脚本不会自动重启）
... -Apply -SetMachineEnv
```

脚本对 `config.env` 的处理：

- 删除 `DEEPSEEK_API_KEY` / `ENROLLMENT_TOKEN` / `ERP_MCP_TOKEN` / `DSH_MCP_GATEWAY_TOKEN`；
- 删除 7 个密钥/指针键（`ERP_MCP_TOKEN_FILE`、`DSH_MCP_GATEWAY_TOKEN_FILE`、`MTLS_*`、
  `SESSION_RESOURCE_PRIVATE_KEY`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE`）及其注释行，避免路径残留；
  （**2026-12-26 同步**：S0-4 要求 `SESSION_PROTOCOL_ENABLED` 与 `SESSION_TRUSTED_PUBLIC_KEYS_FILE` 最终位于受限 `resident.env`，不在 `config.env`；`config.env` inline `SESSION_TRUSTED_PUBLIC_KEYS` 迁移验证后移除；本卡脚本不改语义，执行需另批授权）
- 保留 `CONTROL_PLANE` / `NODE_ID` / `INSTANCE_ID` / `DSH_*` / `ERP_MCP_ENABLED` / `ERP_MCP_URL` /
  心跳与并发等非密配置；
- 不写入任何 `C:\eaagp\secrets` 绝对路径（只在 `RESIDENT_CONFIG` 指向的受限文件里出现）。

`secrets\resident.env` 由 `config.env`（或已有 `node-agent\resident.env`）复制后叠加密钥值/新指针生成；
若已有 `node-agent\resident.env`，脚本在写入受限副本后**删除该旧文件**，避免两份配置漂移。

### 3.4 `RESIDENT_CONFIG` 注入（必须）

`resident.mjs` 只在启动时读取 `RESIDENT_CONFIG`（缺省 `<node-agent>\resident.env`）：

```text
RESIDENT_CONFIG=C:\eaagp\secrets\resident.env
```

- 机器级（管理员，影响本机所有会话）：
  ```powershell
  [Environment]::SetEnvironmentVariable('RESIDENT_CONFIG', 'C:\eaagp\secrets\resident.env', 'Machine')
  ```
- 或计划任务级（任务定义里的环境变量；按现场任务名配置）；
- 该变量**不能只写在 `config.env`**：supervisor 不读 `config.env`，只有 node-agent 子进程读；
- 设置后用 `[Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')` 复核（重启任务后生效）。

### 3.5 ACL

脚本执行（`-SkipAcl` 仅用于隔离演练）：

```powershell
icacls C:\eaagp\secrets /inheritance:r
icacls C:\eaagp\secrets /grant:r "NT AUTHORITY\SYSTEM:(OI)(CI)F" "BUILTIN\Administrators:(OI)(CI)F"
icacls C:\eaagp\secrets /grant:r "<DOMAIN\user>:(OI)(CI)R"
# 移除宽泛主体（不存在时返回非零，脚本忽略）
icacls C:\eaagp\secrets /remove:g "BUILTIN\Users" "NT AUTHORITY\Authenticated Users" "Everyone"
# 每个文件：/inheritance:r + SYSTEM/Administrators F + 明确指定的节点本机 ops/交互账户(实际 DOMAIN\user，由 P0 记录):R
```

复核（记录输出作为证据，不打印文件内容）：

```powershell
icacls C:\eaagp\secrets
Get-ChildItem C:\eaagp\secrets -File | Select-Object Name, Length, LastWriteTime
```

> 若节点仍与 Agent 同账号运行，ACL 只限制其他账号；这已在本手册与 `node-token-hygiene.md` §1.2 明确。

### 3.6 重启与验收

```powershell
cd C:\eaagp\node-agent
npm run resident
# 或 plan task：schtasks /End /TN "MfgDshNodeAgentResident"; schtasks /Run /TN "MfgDshNodeAgentResident"
# 主任务：      schtasks /End /TN "MfgDshNodeAgentSystem";  schtasks /Run /TN "MfgDshNodeAgentSystem"
# 2026-12-26 同步：唯一规范任务为 MfgDshNodeAgentSystem（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；
# 遗留 MfgDshNodeAgentResident 已按Owner 2A-2 独立节点维护窗口禁用（不删除），不得启动；两个入口共享锁，不得同时启动

Get-Content C:\eaagp\node-agent\.runtime\node-agent-resident.out.log -Tail 80 |
  Select-String 'DSH gateway token|erp MCP|ready|activate'
```

通过标准（任一失败按 §3.7 回滚）：

- 心跳恢复、`observed.status=ready`；
- 日志出现 `[node-agent] DSH gateway token ready for permission-pep /gateway/mcp/check (source=file)`；
- ERP MCP `probe ok: tools=5 (whitelist match)`（若仍启用）；
- 一次只读 TaskRun：PEP `decision=allow, requestId≠null`、`tool_invocations>0`；
- 治理面不再出现该节点的 `/gateway/mcp/check` 401。

### 3.7 回滚

```powershell
# 先停代理
cd C:\eaagp\node-agent; npm run resident:stop
# 回滚最新一次迁移（或 -BackupId <stamp>）
powershell -NoProfile -ExecutionPolicy Bypass `
  -File C:\eaagp\deploy\secrets\migrate-node-secrets.ps1 `
  -NodeAgentDir C:\eaagp\node-agent -SecretsDir C:\eaagp\secrets -Rollback
# 启动 + 按 §3.6 验收
npm run resident
```

回滚会：按字节还原 `config.env`、移回所有凭据文件、恢复原 `resident.env`（若原来存在）、
恢复/删除机器级 `RESIDENT_CONFIG`。`secrets\.migration-backup\<stamp>` 保留作审计，不自动删除。

### 3.8 轮换（本阶段不执行）

- 按 [`node-token-hygiene.md`](./node-token-hygiene.md) §4 的授权/窗口流程执行；
- 迁移只改变文件位置，**不签发新凭据**，旧 JWT 仍在过期前有效；
- 轮换台账字段（时间/操作人/凭据类型/新旧值 sha256 前 12 位/到期/验证证据/回滚截止）沿用 §4.5；
- 到期前要点：先签发新值 → 落到 `secrets` → 改受限配置 → 重启 → 验证 → 旧值自然过期或 revoke。
- 迁移后 `DEEPSEEK_API_KEY` 若放在机器级 env，仍在向量 C（子进程可读）；优先企业网关/短期 STS（P1 建议）。

---

## 4. 节点包构建流水线

### 4.1 一条命令

```powershell
# 默认版本 = node-agent/package.json version，输出到 deploy/dist/
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\build-node-pkg.ps1

# 指定版本（建议把窗口日期放进版本，便于现场识别）
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\build-node-pkg.ps1 -Version 1.0.0-20261126

# 直接使用 node（等价）
node deploy/pkg/build-node-pkg.mjs --version 1.0.0-20261126 --out-dir deploy/dist
```

输出（`deploy/dist/` 已被 `.gitignore` 的 `dist/` 规则忽略，`git check-ignore` 已验证）：

```text
deploy/dist/eaagp-node-pkg-<version>.zip
deploy/dist/eaagp-node-pkg-<version>.manifest.json   # 含 archive.sha256/size
deploy/dist/eaagp-node-pkg-<version>.sha256          # "<sha256>  <zipname>"
```

### 4.2 包内容（与现有手工包核对）

| 目录 | 内容 | 说明 |
|---|---|---|
| `node-agent/` | `node-agent.mjs`、`resident.mjs`、`stop-resident.mjs`、`verify-resident-recovery.mjs`、`context-delivery.mjs`、`event-outbox.mjs`、`tool-events.mjs`、`transport.mjs`、`erp-mcp.mjs`、`gateway-token.mjs`、`ontology-agent-index.mjs`、`ontology-artifact.mjs`、`ontology-provider.mjs`、`session-*.mjs`、`package.json`、`release-trusted-public-keys.json`、安装脚本、`README.md`、两个 `.example` | 28 个文件；测试目录默认不打入（`-IncludeTests` 可加） |
| `bundles/` | `ontology-provider`、`permission-pep`（含 `mcp-gateway-guard.js`、`mcp-tool-name.js`、`locale/`）、`erp-mcp-tool-scope`、`artifact-skill-provider`、`skill-registry`、`sdk-preset-binding`、`preset-pmc-planning`、`replay-enable` | 36 个文件；bundle 的 `test/` 默认排除 |
| 根 | `INSTALL.txt`、`MANIFEST.json` | 现场安装/校验指引与清单 |

**永不打包**：`config.env`、`resident.env`、`.env*`、`*.jwt`、`*.pem`、`*.key`、`*.p12`、`*.pfx`、
`*.bak-*`、日志、`deploy/dist`、测试临时文件。构建时先做文件名拒绝，再做内容扫描；命中即失败、不写 zip。

### 4.3 `MANIFEST.json`

```json
{
  "schemaVersion": "eaagp.node-pkg-manifest/v1",
  "package": { "name": "eaagp-node-pkg", "version": "1.0.0", "nodeEngine": ">=18" },
  "components": { "nodeAgent": { "name": "@mfg/node-agent", "version": "1.0.0", "files": 28 },
                  "bundles": [ { "dir": "permission-pep", "name": "@mfg/permission-pep", "version": "0.1.0" } ] },
  "build": { "tool": "deploy/pkg/build-node-pkg.mjs", "deterministic": true,
             "zipTimestamp": "1980-01-01T00:00:00Z", "compression": "deflate-9-with-store-fallback" },
  "payloadDigest": "sha256:<rows>",
  "fileCount": 64,
  "totalBytes": 390680,
  "files": [ { "path": "node-agent/node-agent.mjs", "size": 0, "sha256": "..." } ]
}
```

`payloadDigest` 定义：按 `path` 升序，对每行 `path<TAB>size<TAB>sha256<LF>` 拼接后取 sha256。
同目录 `.manifest.json` 额外带 `archive: {file,size,sha256}`，便于不打开 zip 先校验整包。

### 4.4 可复现规则

- 条目顺序：按路径排序，不依赖文件系统枚举顺序；
- 时间戳固定 `1980-01-01 00:00:00`（ZIP 最小合法日期），无 extra field / data descriptor / 注释；
- 压缩：deflate level 9；压不小则 STORE（同一输入结果确定）；
- 清单不含构建时间、绝对路径、用户名、主机名；
- 版本默认取自 `node-agent/package.json`；覆盖版本只影响文件名与清单，不改变内容 digest。
- **2026-12-26 C1 LF 重冻结同步（PR #183）**：构建器在计算 size/sha256/payloadDigest/打包前对文本 payload 统一规范化 LF（CRLF/CR→LF；二进制保持不变；幂等）；`.gitattributes` 钉 `node-agent/**`、`bundles/**` `text eol=lf`；新冻结身份为基线 `1.0.0-p1-25-b1-lf1`（`c1db68ad…91630`，206,373 B）与目标 `1.0.0-p1-26-item117-lf1`（`782963ab…bd2a0`，211,043 B），72/72 全 LF/0 CRLF；旧 `1.0.0-p1-25-b1`/`da353ff1…` 已 superseded（保留历史/回滚点）。

### 4.5 校验（发布前/节点上）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass `
  -File deploy\verify-node-pkg.ps1 -Zip deploy\dist\eaagp-node-pkg-1.0.0.zip

# 输出 15 项检查：archive-readable / no-duplicate-entries / manifest-present / manifest-schema /
# manifest-file-count / install-present / no-extra-entries / payload-present / payload-digest /
# manifest-payload-digest / deterministic-archive / no-credential-files / no-secret-content /
# sibling-manifest / sibling-manifest-payload
# 期望最后一行：verify-node-pkg: PASS
```

节点侧也可先跑同一脚本（只需 Node，不执行包内代码），再按 `INSTALL.txt` 解压/复制；
**不要覆盖 `config.env` / `resident.env` / 信任库**。**2026-12-26 同步**：item 117 升级窗口须复制 `node-agent` 与 `bundles` 两目录、备份后清理 2 个非 MANIFEST 测试文件与 allowlist 外文件，并在启动前完成 72/72 raw MANIFEST 校验（0 CRLF）；受控脚本草稿见 PR #183 `deploy/node/b-1-node-upgrade.ps1`（未执行，待 A/C review）。

### 4.6 发布（NOT RUN）

- 现有 `deploy/publish-node-pkg-*.sh` 是把 zip 复制到 Caddy 静态目录并校验 HTTP/sha256 的模板；
  新包命名不同，发布时把 `SRC/NAME` 换成 `eaagp-node-pkg-<version>.zip` 即可；
- 发布前必须 `verify-node-pkg.ps1` PASS，并记录 `sha256` 到节点更新单；
- 本卡未上传服务器、未改 Caddy、未在节点下载。

---

## 5. erp-mcp.jwt 退役准备

### 5.1 开关语义（代码事实）

| 开关 | 效果 |
|---|---|
| `ERP_MCP_ENABLED=false`（或删除） | `resolveErpMcpRegistration()` 返回 `disabled`：不注册 MCP、不探测、不读 `ERP_MCP_TOKEN(_FILE)` |
| `DSH_MCP_GATEWAY_TOKEN(_FILE)` | **与 `ERP_MCP_ENABLED` 无关**：`node-agent.mjs` 每次 spawn 都会解析并注入 DSH 子进程 env |

因此**必须同时**：`ERP_MCP_ENABLED=false` + 清空 `DSH_MCP_GATEWAY_TOKEN` / `DSH_MCP_GATEWAY_TOKEN_FILE`；
只做前者仍会把 Bearer 放进子进程 env。停用后持久化的 `erp-mcp.jwt` 若仍留在磁盘，Agent 仍可 `read`，
应在过期后删除（或先 ACL 收紧）。

### 5.2 执行

```powershell
# 0) 计划：不写文件；显示各配置文件的 ERP_MCP_ENABLED 现值、要删除的键、JWT exp/是否过期
powershell -NoProfile -ExecutionPolicy Bypass `
  -File C:\eaagp\deploy\secrets\retire-erp-mcp-token.ps1 `
  -NodeAgentDir C:\eaagp\node-agent -SecretsDir C:\eaagp\secrets

# 1) 执行（先停代理；同时处理 config.env 与 secrets\resident.env）
... -Apply

# 2) 确认令牌已过期后再删文件（脚本会先备份；未过期需 -Force）
... -Apply -DeleteTokenFile

# 3) 重启（让 env/配置重新解析）
cd C:\eaagp\node-agent
npm run resident:stop
npm run resident
```

脚本对每个目标文件：`ERP_MCP_ENABLED=false`（缺失则追加），删除 4 个 token 键（含注释行）；
备份与 `retire.json` 写入 `C:\eaagp\secrets\.retire-backup\<stamp>\`。

### 5.3 D1-C 场景验证（停用后）

```powershell
# 1) 启动日志：不应出现注册/注入成功行
Get-Content C:\eaagp\node-agent\.runtime\node-agent-resident.out.log -Tail 100 |
  Select-String 'erp MCP|DSH gateway token'
# 期望：无 "erp MCP registration enabled"；
#       无 "DSH gateway token ready"；
#       允许一次性 "DSH gateway token not injected ..."（预期安全行为）

# 2) 会话工具面：只读 TaskRun 的 visibleTools 不含 mcp__erp__*
#    可在治理面任务详情/节点日志中检查 MFG_POLICY_EVENT 的 visibleTools

# 3) 治理面日志：该节点不再产生新的 /gateway/mcp/check 401
#    4) fail-closed 探针（不带任何凭据，期望 401；证明没有可用 token）
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://eaagp.lcetron.com:4433/gateway/mcp/check `
  -H 'content-type: application/json' -d '{"server":"erp","tool":"erp.query_work_order"}'
```

通过标准：日志无注册/注入成功行；`visibleTools` 无 `mcp__erp__*`；治理面无该节点新 401；
节点心跳、Artifact 收敛、普通任务不受影响。

### 5.4 回滚

```powershell
cd C:\eaagp\node-agent; npm run resident:stop
powershell -NoProfile -ExecutionPolicy Bypass `
  -File C:\eaagp\deploy\secrets\retire-erp-mcp-token.ps1 `
  -NodeAgentDir C:\eaagp\node-agent -SecretsDir C:\eaagp\secrets -Rollback
# 或 -Backup <备份目录> / -BackupId <stamp>
npm run resident
# 按 node-token-hygiene.md §4.3 重新验证 gateway token / MCP probe
```

回滚按字节还原两个配置文件，并恢复被删除的 token 文件（若有）。若 token 已自然过期，
恢复后 MCP 仍会 401 fail-closed —— 需要重新签发才能恢复工具。

### 5.5 时间线

| 时间 | 状态 |
|---|---|
| `erp-mcp.jwt` exp（E2E 值为 `2026-11-25T15:40:42Z`）之后 | 旧 JWT 无效；PEP/MCP 401 fail-closed，任务显式失败、不伪造数据 |
| 执行 §5.2 后 | DSH 不注册 ERP MCP，无 `mcp__erp__*` 工具，不再发 `/gateway/mcp/check` |
| 需要恢复时 | 按 §5.4 回滚 + 重新签发有效 token（RIT 迁移见 P1-7 runbook §6） |

> RIT 方向：P1-7 已支持节点用短期 RIT 替代 admin JWT；节点侧刷新循环与把 RIT 放入
> 既有 `gateway-token` 槽位属于后续节点迁移窗口，**本卡未改 node-agent 运行语义**。

---

## 6. 本次验证证据（2026-11-25，本机）

| # | 验证 | 命令 | 结果 |
|---|---|---|---|
| 1 | JS 语法 | `node --check deploy/pkg/*.mjs deploy/pkg/lib/*.mjs` | 0 error |
| 2 | PowerShell 解析 | `Parser::ParseFile` 两个 `.ps1` | 0 error |
| 3 | 构建 #1 | `node deploy/pkg/build-node-pkg.mjs --version 1.0.0` | 64 files / 163038 bytes |
| 4 | 构建 #2 | 同命令重复 | zip sha256 与 #1 **完全一致** |
| 5 | 包校验 | `node deploy/pkg/verify-node-pkg.mjs deploy/dist/eaagp-node-pkg-1.0.0.zip` | 15 项全 PASS |
| 6 | 凭证扫描 | 构建内置扫描 | 64 files / 0 findings |
| 7 | 扫描器正向自测 | 伪造 JWT 字符串（命令行，不落盘） | 命中 `jwt-compact` + `secret-env-assignment` |
| 8 | 迁移 dry-run | 隔离夹具 `deploy/dist/_migrate-test` | 无目录/文件/ACL 变更 |
| 9 | 迁移 apply | 同夹具 `-Apply -SkipAcl -SkipProcessCheck` | `config.env` 去密、`resident.env` 含密钥/新指针、JWT 已移出 |
| 10 | 迁移 rollback | `-Rollback -BackupId <stamp>` | `config.env` sha256 与备份一致、文件/目录还原 |
| 11 | 退役 dry-run/apply/rollback | 隔离夹具 `_retire-test` | `ERP_MCP_ENABLED=false`、4 键删除、过期 JWT 删除、回滚全还原 |

构建产物（本机，`deploy/dist/`）：

```text
zip            = eaagp-node-pkg-1.0.0.zip
zip sha256     = bc4f3f9bffe883a5c2359cc0258eb733fad2a359e90ffa90d3ef93503765d4ca
zip size       = 163038
payloadDigest  = sha256:5e3db374366e65415ad75aeb327af1597fe60575281e3b4b99c377e502a167e2
fileCount      = 64
```

> 该哈希是本机 Node v24.19.0 的产物；不同 Node/zlib 版本可能产生不同压缩字节。复现性结论是
> “同一构建环境、同一输入 → 同一输出”；跨环境分发以 `MANIFEST.json` 的文件级 sha256 为准。

---

## 7. NOT RUN（明确保留）

| 项 | 原因 |
|---|---|
| `C:\eaagp\secrets` 创建 / ACL 收紧 | 无节点机权限；需管理员与窗口 |
| 生产 `config.env` / `resident.env` 实际迁移 | 本卡仅脚本 + 隔离演练 |
| 任何 token 轮换 / 吊销 / 删除 | Human 决定暂不轮换；需授权 |
| `RESIDENT_CONFIG` 机器级设置与重启 | 需窗口；脚本不会自动执行 |
| `ERP_MCP_ENABLED=false` 生产停用 | 依赖 token 过期与节点停服窗口 |
| 节点包上传 Caddy / 节点下载更新 | 未访问服务器，未改生产 |
| 真实节点 D1-C 验证（日志/工具面/401） | 需生产节点与治理面权限 |
| 历史 `task_run.result.events` 清理 | 与 task-82 一致：默认不执行 |
| 跨 Node 版本可复现性 | 只验证同环境两次一致；跨版本未验证 |
| item 117 阶段 1 C1 LF1 包 | 仅本地离线构建/校验与 PR #183 CI；**未发布/未部署/未安装节点**；旧 p1-25-b1 已 superseded |
| S0-4 方案 1 配置收敛（补两键/受限信任库/卫生项） | 需Owner 2A-2 独立节点维护窗口；**NOT RUN**；升级窗口维持零配置变更 |

---

## 8. 相关文件

- [`node-token-hygiene.md`](./node-token-hygiene.md)（暴露证据、ACL/轮换/停用/历史清理模板）
- [`p1-7-runtime-identity-runbook.md`](./p1-7-runtime-identity-runbook.md)（RIT 迁移与 admin JWT 退役方向）
- [`p0-7-deploy-runbook.md`](./p0-7-deploy-runbook.md) §11 Caddy/审批、§12 ERP SSH 写
- `deploy/secrets/README.md`、`deploy/secrets/*.ps1`
- `deploy/build-node-pkg.ps1`、`deploy/verify-node-pkg.ps1`、`deploy/pkg/**`
- `node-agent/README.md`（凭据卫生、ERP MCP、gateway token 语义）
